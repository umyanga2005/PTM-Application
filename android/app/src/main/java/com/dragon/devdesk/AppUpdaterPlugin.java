package com.dragon.devdesk;

import android.content.Intent;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

@CapacitorPlugin(name = "AppUpdater")
public class AppUpdaterPlugin extends Plugin {

    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    private boolean isAllowedGithubUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.isEmpty()) return false;
        try {
            URI uri = URI.create(rawUrl);
            if (!"https".equalsIgnoreCase(uri.getScheme())) return false;
            String host = uri.getHost() != null ? uri.getHost().toLowerCase(Locale.ROOT) : "";
            return (
                host.equals("api.github.com") ||
                host.equals("github.com") ||
                host.endsWith(".githubusercontent.com") ||
                host.endsWith(".blob.core.windows.net")
            );
        } catch (Exception e) {
            return false;
        }
    }

    private void emitProgress(String stage, int percent, long bytesDownloaded, long totalBytes, String message) {
        JSObject data = new JSObject();
        data.put("stage", stage);
        data.put("percent", percent);
        data.put("bytesDownloaded", bytesDownloaded);
        data.put("totalBytes", totalBytes);
        data.put("message", message);
        notifyListeners("updateProgress", data);
    }

    private boolean isZipFile(File file) {
        try (FileInputStream fis = new FileInputStream(file)) {
            byte[] header = new byte[2];
            int read = fis.read(header);
            return read == 2 && header[0] == 0x50 && header[1] == 0x4B;
        } catch (Exception e) {
            return false;
        }
    }

    private File extractApkFromZip(File zipFile, File downloadDir) throws Exception {
        String canonicalDownloadRoot = downloadDir.getCanonicalPath() + File.separator;
        File chosenApk = null;

        try (ZipInputStream zis = new ZipInputStream(new BufferedInputStream(new FileInputStream(zipFile)))) {
            ZipEntry entry;
            while ((entry = zis.getNextEntry()) != null) {
                if (entry.isDirectory()) {
                    zis.closeEntry();
                    continue;
                }
                String rawEntryName = entry.getName();
                String baseName = new File(rawEntryName).getName().replaceAll("[^A-Za-z0-9._-]", "_");
                if (!baseName.toLowerCase(Locale.ROOT).endsWith(".apk")) {
                    zis.closeEntry();
                    continue;
                }

                File candidate = new File(downloadDir, baseName);
                if (!candidate.getCanonicalPath().startsWith(canonicalDownloadRoot)) {
                    throw new Exception("Blocked unsafe APK entry path in archive.");
                }

                File partOut = new File(downloadDir, baseName + ".part");
                try (FileOutputStream fos = new FileOutputStream(partOut)) {
                    byte[] buffer = new byte[16384];
                    int len;
                    while ((len = zis.read(buffer)) != -1) {
                        fos.write(buffer, 0, len);
                    }
                    fos.flush();
                }

                if (candidate.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    candidate.delete();
                }
                if (!partOut.renameTo(candidate)) {
                    throw new Exception("Could not finalize extracted APK file.");
                }

                if (chosenApk == null || baseName.toLowerCase(Locale.ROOT).contains("dragon")) {
                    chosenApk = candidate;
                }
                zis.closeEntry();
            }
        }

        if (chosenApk == null || !chosenApk.exists()) {
            throw new Exception("Downloaded GitHub Actions archive did not contain an Android .apk file.");
        }
        return chosenApk;
    }

    @PluginMethod
    public void getAppVersion(PluginCall call) {
        try {
            PackageInfo info = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            JSObject ret = new JSObject();
            ret.put("versionName", info.versionName != null ? info.versionName : "1.0.0");
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                ret.put("versionCode", info.getLongVersionCode());
            } else {
                ret.put("versionCode", info.versionCode);
            }
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Unable to read installed app version", e);
        }
    }

    @PluginMethod
    public void downloadAndInstallApk(PluginCall call) {
        String apiUrl = call.getString("apiUrl", "");
        String rawName = call.getString("fileName", "Dragon-DevDesk-Android.apk");
        String token = call.getString("token", "");
        long expectedSize = call.getInt("expectedSize", 0);

        if (!isAllowedGithubUrl(apiUrl)) {
            call.reject("Invalid GitHub build download URL.");
            return;
        }

        String safeName = new File(rawName != null ? rawName : "Dragon-DevDesk-Android.apk")
            .getName()
            .replaceAll("[^A-Za-z0-9._-]", "_");
        if (!safeName.toLowerCase(Locale.ROOT).endsWith(".apk")) {
            safeName = "Dragon-DevDesk-Android.apk";
        }

        File downloadDir = getContext().getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
        if (downloadDir == null) {
            call.reject("External downloads directory unavailable.");
            return;
        }
        if (!downloadDir.exists() && !downloadDir.mkdirs()) {
            call.reject("Could not create update download directory.");
            return;
        }

        final String finalApkName = safeName;
        final File tempDownloadFile = new File(downloadDir, "dragon-update-download.tmp");
        final File tempPartFile = new File(downloadDir, "dragon-update-download.tmp.part");

        executor.execute(() -> {
            HttpURLConnection activeConn = null;
            try {
                emitProgress("downloading", 0, 0, expectedSize, "Connecting to GitHub Actions build...");

                String currentUrl = apiUrl;
                int status = -1;
                for (int hop = 0; hop < 6; hop++) {
                    if (!isAllowedGithubUrl(currentUrl)) {
                        throw new Exception("Unexpected download redirect host.");
                    }
                    URL parsedUrl = new URL(currentUrl);
                    HttpURLConnection conn = (HttpURLConnection) parsedUrl.openConnection();
                    conn.setInstanceFollowRedirects(false);
                    conn.setConnectTimeout(20000);
                    conn.setReadTimeout(120000);
                    conn.setRequestProperty("User-Agent", "Dragon-DevDesk-Android");

                    if (hop == 0) {
                        conn.setRequestProperty("Accept", "application/vnd.github+json");
                        conn.setRequestProperty("X-GitHub-Api-Version", "2022-11-28");
                        if (token != null && !token.trim().isEmpty()) {
                            conn.setRequestProperty("Authorization", "Bearer " + token.trim());
                        }
                    }

                    status = conn.getResponseCode();
                    if (status == 301 || status == 302 || status == 303 || status == 307 || status == 308) {
                        String location = conn.getHeaderField("Location");
                        conn.disconnect();
                        if (location == null || location.isEmpty()) {
                            throw new Exception("Download redirect missing target location.");
                        }
                        currentUrl = parsedUrl.toURI().resolve(location).toString();
                        continue;
                    }
                    activeConn = conn;
                    break;
                }

                if (activeConn == null || status < 200 || status >= 300) {
                    throw new Exception("GitHub returned HTTP " + status + " while downloading build.");
                }

                long contentLength = activeConn.getContentLengthLong();
                long totalBytes = contentLength > 0 ? contentLength : expectedSize;
                long downloaded = 0;
                long lastEmit = 0;

                try (InputStream in = activeConn.getInputStream();
                     FileOutputStream out = new FileOutputStream(tempPartFile)) {
                    byte[] buffer = new byte[16384];
                    int read;
                    while ((read = in.read(buffer)) != -1) {
                        out.write(buffer, 0, read);
                        downloaded += read;
                        long now = System.currentTimeMillis();
                        if (now - lastEmit >= 150) {
                            int pct = totalBytes > 0 ? (int) Math.min(88, (downloaded * 88L) / totalBytes) : 45;
                            emitProgress("downloading", pct, downloaded, totalBytes, "Downloading build archive (" + pct + "%)...");
                            lastEmit = now;
                        }
                    }
                    out.flush();
                }

                if (tempDownloadFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    tempDownloadFile.delete();
                }
                if (!tempPartFile.renameTo(tempDownloadFile)) {
                    throw new Exception("Could not finalize downloaded update file.");
                }

                File destApk;
                if (isZipFile(tempDownloadFile)) {
                    emitProgress("extracting", 92, downloaded, totalBytes > 0 ? totalBytes : downloaded, "Extracting APK from GitHub Actions archive...");
                    destApk = extractApkFromZip(tempDownloadFile, downloadDir);
                    //noinspection ResultOfMethodCallIgnored
                    tempDownloadFile.delete();
                } else {
                    destApk = new File(downloadDir, finalApkName);
                    if (destApk.exists()) {
                        //noinspection ResultOfMethodCallIgnored
                        destApk.delete();
                    }
                    if (!tempDownloadFile.renameTo(destApk)) {
                        throw new Exception("Could not prepare downloaded APK file.");
                    }
                }

                emitProgress("installing", 100, downloaded, totalBytes > 0 ? totalBytes : downloaded, "Opening Android Package Installer...");

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !getContext().getPackageManager().canRequestPackageInstalls()) {
                    Intent permIntent = new Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + getContext().getPackageName())
                    );
                    permIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    getContext().startActivity(permIntent);

                    JSObject ret = new JSObject();
                    ret.put("installedPromptOpened", false);
                    ret.put("needsUnknownSourcesPermission", true);
                    ret.put("filePath", destApk.getAbsolutePath());
                    call.resolve(ret);
                    return;
                }

                Uri apkUri = FileProvider.getUriForFile(
                    getContext(),
                    getContext().getPackageName() + ".fileprovider",
                    destApk
                );
                Intent installIntent = new Intent(Intent.ACTION_VIEW);
                installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
                installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(installIntent);

                JSObject ret = new JSObject();
                ret.put("installedPromptOpened", true);
                ret.put("needsUnknownSourcesPermission", false);
                ret.put("filePath", destApk.getAbsolutePath());
                call.resolve(ret);
            } catch (Exception e) {
                emitProgress("error", 0, 0, 0, e.getMessage() != null ? e.getMessage() : "APK update failed");
                call.reject(e.getMessage() != null ? e.getMessage() : "APK update failed", e);
            } finally {
                if (activeConn != null) activeConn.disconnect();
            }
        });
    }
}
