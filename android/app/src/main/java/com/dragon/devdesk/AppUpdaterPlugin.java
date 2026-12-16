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
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "AppUpdater")
public class AppUpdaterPlugin extends Plugin {

    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    private boolean isAllowedGithubUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.isEmpty()) return false;
        try {
            URI uri = URI.create(rawUrl);
            if (!"https".equalsIgnoreCase(uri.getScheme())) return false;
            String host = uri.getHost() != null ? uri.getHost().toLowerCase() : "";
            return (
                host.equals("api.github.com") ||
                host.equals("github.com") ||
                host.equals("objects.githubusercontent.com") ||
                host.equals("release-assets.githubusercontent.com") ||
                host.endsWith(".githubusercontent.com")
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

    @PluginMethod
    public void getAppVersion(PluginCall call) {
        try {
            PackageInfo info = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            JSObject ret = new JSObject();
            ret.put("versionName", info.versionName != null ? info.versionName : "0.4.0");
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
            call.reject("Invalid GitHub release download URL.");
            return;
        }

        String safeName = new File(rawName != null ? rawName : "Dragon-DevDesk-Android.apk").getName().replaceAll("[^A-Za-z0-9._-]", "_");
        if (!safeName.toLowerCase().endsWith(".apk")) {
            call.reject("Release asset is not an Android APK.");
            return;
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

        final File destFile = new File(downloadDir, safeName);
        final File partFile = new File(downloadDir, safeName + ".part");

        executor.execute(() -> {
            HttpURLConnection initialConn = null;
            HttpURLConnection streamConn = null;
            try {
                emitProgress("downloading", 0, 0, expectedSize, "Connecting to GitHub for " + safeName + "...");

                URL url = new URL(apiUrl);
                initialConn = (HttpURLConnection) url.openConnection();
                initialConn.setInstanceFollowRedirects(false);
                initialConn.setConnectTimeout(20000);
                initialConn.setReadTimeout(60000);
                initialConn.setRequestProperty("Accept", "application/octet-stream");
                initialConn.setRequestProperty("X-GitHub-Api-Version", "2022-11-28");
                initialConn.setRequestProperty("User-Agent", "Dragon-DevDesk-Android");
                if (token != null && !token.trim().isEmpty()) {
                    initialConn.setRequestProperty("Authorization", "Bearer " + token.trim());
                }

                int status = initialConn.getResponseCode();
                if (status == 301 || status == 302 || status == 303 || status == 307 || status == 308) {
                    String location = initialConn.getHeaderField("Location");
                    if (!isAllowedGithubUrl(location)) {
                        throw new Exception("Unexpected download redirect host.");
                    }
                    initialConn.disconnect();
                    initialConn = null;

                    streamConn = (HttpURLConnection) new URL(location).openConnection();
                    streamConn.setInstanceFollowRedirects(true);
                    streamConn.setConnectTimeout(20000);
                    streamConn.setReadTimeout(120000);
                    streamConn.setRequestProperty("User-Agent", "Dragon-DevDesk-Android");
                    status = streamConn.getResponseCode();
                } else {
                    streamConn = initialConn;
                    initialConn = null;
                }

                if (status < 200 || status >= 300) {
                    throw new Exception("GitHub returned HTTP " + status + " while downloading APK.");
                }

                long contentLength = streamConn.getContentLengthLong();
                long totalBytes = contentLength > 0 ? contentLength : expectedSize;
                long downloaded = 0;
                long lastEmit = 0;

                try (InputStream in = streamConn.getInputStream();
                     FileOutputStream out = new FileOutputStream(partFile)) {
                    byte[] buffer = new byte[16384];
                    int read;
                    while ((read = in.read(buffer)) != -1) {
                        out.write(buffer, 0, read);
                        downloaded += read;
                        long now = System.currentTimeMillis();
                        if (now - lastEmit >= 150) {
                            int pct = totalBytes > 0 ? (int) Math.min(99, (downloaded * 100L) / totalBytes) : 50;
                            emitProgress("downloading", pct, downloaded, totalBytes, "Downloading " + safeName + " (" + pct + "%)...");
                            lastEmit = now;
                        }
                    }
                    out.flush();
                }

                if (destFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    destFile.delete();
                }
                if (!partFile.renameTo(destFile)) {
                    throw new Exception("Could not finalize downloaded APK file.");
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
                    ret.put("filePath", destFile.getAbsolutePath());
                    call.resolve(ret);
                    return;
                }

                Uri apkUri = FileProvider.getUriForFile(
                    getContext(),
                    getContext().getPackageName() + ".fileprovider",
                    destFile
                );
                Intent installIntent = new Intent(Intent.ACTION_VIEW);
                installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
                installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(installIntent);

                JSObject ret = new JSObject();
                ret.put("installedPromptOpened", true);
                ret.put("needsUnknownSourcesPermission", false);
                ret.put("filePath", destFile.getAbsolutePath());
                call.resolve(ret);
            } catch (Exception e) {
                emitProgress("error", 0, 0, 0, e.getMessage() != null ? e.getMessage() : "APK download failed");
                call.reject(e.getMessage() != null ? e.getMessage() : "APK download failed", e);
            } finally {
                if (initialConn != null) initialConn.disconnect();
                if (streamConn != null) streamConn.disconnect();
            }
        });
    }
}
