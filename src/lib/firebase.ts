import { Capacitor } from '@capacitor/core';
import { FirebaseAuthentication } from '@capacitor-firebase/authentication';
import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithCredential,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import type {
  AppReleaseInfo,
  GitHubUpdateSettingsState,
  ReleaseAssetInfo,
  UpdateInstallProgress,
} from '../types/workdesk';

export const ALLOWED_GOOGLE_EMAIL = 'isurukarunarathna2050@gmail.com';

export interface ElectronDesktopBridge {
  isElectron: boolean;
  platform: string;
  port: number;
  appVersion?: string;
  appCommitSha?: string;
  openGoogleAuth: () => Promise<{
    idToken?: string | null;
    accessToken?: string | null;
    error?: string;
  }>;
  getUpdateSettings?: () => Promise<GitHubUpdateSettingsState>;
  saveUpdateSettings?: (payload: {
    repo: string;
    branch: string;
    token?: string;
  }) => Promise<GitHubUpdateSettingsState>;
  clearUpdateToken?: () => Promise<GitHubUpdateSettingsState>;
  testGithubConnection?: (payload?: {
    repo?: string;
    branch?: string;
    token?: string;
  }) => Promise<{
    ok: boolean;
    repoFullName?: string;
    branch?: string;
    headCommitShort?: string;
    actionsAccessible?: boolean;
    private?: boolean;
    warning?: string;
    error?: string;
  }>;
  checkForUpdates?: () => Promise<{ ok: boolean; release?: AppReleaseInfo; error?: string }>;
  downloadAndInstallUpdate?: (payload: {
    asset: ReleaseAssetInfo;
    commitSha?: string;
  }) => Promise<{ ok: boolean; message?: string; error?: string }>;
  onUpdateProgress?: (cb: (progress: UpdateInstallProgress) => void) => () => void;
}

declare global {
  interface Window {
    dragonDesktop?: ElectronDesktopBridge;
  }
}

export type AppRuntimePlatform = 'android' | 'electron' | 'web';

export function getRuntimePlatform(): AppRuntimePlatform {
  if (typeof window !== 'undefined') {
    if (Capacitor.isNativePlatform()) return 'android';
    if (window.dragonDesktop?.isElectron) return 'electron';
  }
  return 'web';
}

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function isAllowedFirebaseUser(user: User | null): boolean {
  if (!user) return false;
  const emailMatch = (user.email || '').toLowerCase() === ALLOWED_GOOGLE_EMAIL;
  const isGoogleProvider = user.providerData.some((p) => p.providerId === 'google.com');
  return emailMatch && user.emailVerified && isGoogleProvider;
}

export async function signInWithAllowedGoogle(): Promise<User> {
  const runtime = getRuntimePlatform();

  if (runtime === 'android') {
    const result = await FirebaseAuthentication.signInWithGoogle();
    const idToken = result.credential?.idToken;
    if (!idToken) {
      throw new Error(
        'Native Google Sign-In did not return an ID token. Verify google-services.json and your Android SHA-1 fingerprint in Firebase Console.'
      );
    }

    const credential = await signInWithCredential(auth, GoogleAuthProvider.credential(idToken));
    const signedInUser = credential.user;

    if (!isAllowedFirebaseUser(signedInUser)) {
      await FirebaseAuthentication.signOut().catch(() => undefined);
      await signOut(auth);
      throw new Error(
        `Access denied for ${signedInUser.email || 'this account'}. Only ${ALLOWED_GOOGLE_EMAIL} can sign in via Google.`
      );
    }
    return signedInUser;
  }

  if (runtime === 'electron' && window.dragonDesktop) {
    const authPayload = await window.dragonDesktop.openGoogleAuth();
    if (authPayload.error) {
      throw new Error(authPayload.error);
    }
    if (!authPayload.idToken && !authPayload.accessToken) {
      throw new Error('Google Sign-In was cancelled or did not return credentials.');
    }

    const oauthCredential = GoogleAuthProvider.credential(
      authPayload.idToken || null,
      authPayload.accessToken || undefined
    );
    const credential = await signInWithCredential(auth, oauthCredential);
    const signedInUser = credential.user;

    if (!isAllowedFirebaseUser(signedInUser)) {
      await signOut(auth);
      throw new Error(
        `Access denied for ${signedInUser.email || 'this account'}. Only ${ALLOWED_GOOGLE_EMAIL} can sign in via Google.`
      );
    }
    return signedInUser;
  }

  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({
    prompt: 'select_account',
    login_hint: ALLOWED_GOOGLE_EMAIL,
  });

  const credential = await signInWithPopup(auth, provider);
  const signedInUser = credential.user;

  if (!isAllowedFirebaseUser(signedInUser)) {
    await signOut(auth);
    throw new Error(
      `Access denied for ${signedInUser.email || 'this account'}. Only ${ALLOWED_GOOGLE_EMAIL} can sign in via Google.`
    );
  }

  return signedInUser;
}

export async function signOutFirebase(): Promise<void> {
  if (getRuntimePlatform() === 'android') {
    await FirebaseAuthentication.signOut().catch(() => undefined);
  }
  await signOut(auth);
}

export async function testFirestoreConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testFirestoreConnection();
