package com.sonix.discordrpc;

import android.app.Activity;
import android.util.Log;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.lang.reflect.Method;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "DiscordRpcPlugin")
public class DiscordRpcPlugin extends Plugin {
    private static final String TAG = "SonixDiscordRpc";
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private volatile boolean sdkReady = false;
    private volatile boolean initAttempted = false;

    private static native void nativeInit(long applicationId);
    private static native void nativeUpdatePresence(
            String title,
            String artist,
            String thumbnail,
            double duration,
            double position,
            boolean isPlaying
    );
    private static native void nativeClearPresence();
    private static native void nativeShutdown();

    @Override
    public void load() {
        super.load();
        ensureInitialized();
    }

    private synchronized void ensureInitialized() {
        if (initAttempted) {
            return;
        }
        initAttempted = true;

        if (!BuildConfig.DISCORD_SDK_ENABLED) {
            Log.i(TAG, "Discord Social SDK AAR not bundled; Rich Presence disabled cleanly.");
            return;
        }

        try {
            Activity activity = getActivity();
            if (activity != null) {
                Class<?> initClass = Class.forName("com.discord.socialsdk.DiscordSocialSdkInit");
                Method setEngineActivity = initClass.getMethod("setEngineActivity", Activity.class);
                setEngineActivity.invoke(null, activity);
            }
            System.loadLibrary("sonix_discord_rpc");
            nativeInit(BuildConfig.DISCORD_APPLICATION_ID);
            sdkReady = true;
            Log.i(TAG, "Discord Social SDK direct RPC initialized (appId=" + BuildConfig.DISCORD_APPLICATION_ID + ")");
        } catch (Throwable t) {
            sdkReady = false;
            Log.w(TAG, "Discord Social SDK unavailable (safe no-op): " + t.getMessage());
        }
    }

    @PluginMethod
    public void updatePresence(PluginCall call) {
        ensureInitialized();

        JSObject ret = new JSObject();
        ret.put("ok", true);

        if (!sdkReady) {
            ret.put("active", false);
            call.resolve(ret);
            return;
        }

        final String title = call.getString("title", "");
        final String artist = call.getString("artist", "");
        final String thumbnail = call.getString("thumbnail", "");
        final double duration = call.getDouble("duration", 0.0);
        final double position = call.getDouble("position", 0.0);
        final boolean isPlaying = Boolean.TRUE.equals(call.getBoolean("isPlaying", false));

        executor.execute(() -> {
            try {
                if (isPlaying && title != null && !title.trim().isEmpty()) {
                    nativeUpdatePresence(
                            title,
                            artist != null ? artist : "",
                            thumbnail != null ? thumbnail : "",
                            duration,
                            position,
                            true
                    );
                } else {
                    nativeClearPresence();
                }
            } catch (Throwable t) {
                Log.w(TAG, "Discord RPC update skipped: " + t.getMessage());
            }
        });

        ret.put("active", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void clearPresence(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("ok", true);

        if (!sdkReady) {
            ret.put("active", false);
            call.resolve(ret);
            return;
        }

        executor.execute(() -> {
            try {
                nativeClearPresence();
            } catch (Throwable t) {
                Log.w(TAG, "Discord RPC clear skipped: " + t.getMessage());
            }
        });

        ret.put("active", true);
        call.resolve(ret);
    }

    @Override
    protected void handleOnDestroy() {
        if (sdkReady) {
            sdkReady = false;
            executor.execute(() -> {
                try {
                    nativeShutdown();
                } catch (Throwable ignored) {
                }
            });
        }
        executor.shutdown();
        super.handleOnDestroy();
    }
}
