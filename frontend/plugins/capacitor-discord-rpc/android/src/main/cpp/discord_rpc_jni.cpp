#define DISCORDPP_IMPLEMENTATION
#include "discordpp.h"

#include <android/log.h>
#include <jni.h>

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cstdint>
#include <memory>
#include <mutex>
#include <string>
#include <thread>

namespace {

constexpr const char* kLogTag = "SonixDiscordRpcJNI";

std::mutex g_mutex;
std::unique_ptr<discordpp::Client> g_client;
std::atomic<bool> g_thread_running{false};
std::atomic<bool> g_presence_active{false};
std::thread g_callback_thread;
uint64_t g_application_id = 1588593039516106956ULL;

std::string jstringToStdString(JNIEnv* env, jstring jstr) {
    if (!jstr) return "";
    const char* chars = env->GetStringUTFChars(jstr, nullptr);
    if (!chars) return "";
    std::string out(chars);
    env->ReleaseStringUTFChars(jstr, chars);
    return out;
}

std::string truncateUtf8Safe(const std::string& input, size_t maxBytes) {
    if (input.size() <= maxBytes) return input;
    size_t len = maxBytes;
    while (len > 0 && (static_cast<unsigned char>(input[len]) & 0xC0) == 0x80) {
        --len;
    }
    return input.substr(0, len);
}

void ensureCallbackLoopLocked() {
    if (g_thread_running.load()) return;
    g_thread_running.store(true);
    g_callback_thread = std::thread([]() {
        while (g_thread_running.load()) {
            try {
                discordpp::RunCallbacks();
            } catch (...) {
                // Never crash Sonix if Discord client isn't installed or signed in
            }
            const auto sleepMs = g_presence_active.load() ? 50 : 400;
            std::this_thread::sleep_for(std::chrono::milliseconds(sleepMs));
        }
    });
}

void ensureClientLocked() {
    if (!g_client) {
        g_client = std::make_unique<discordpp::Client>();
        g_client->SetApplicationId(g_application_id);
    }
    ensureCallbackLoopLocked();
}

} // namespace

extern "C" JNIEXPORT void JNICALL
Java_com_sonix_discordrpc_DiscordRpcPlugin_nativeInit(
    JNIEnv* /*env*/,
    jclass /*clazz*/,
    jlong applicationId
) {
    std::lock_guard<std::mutex> lock(g_mutex);
    try {
        if (applicationId > 0) {
            g_application_id = static_cast<uint64_t>(applicationId);
        }
        ensureClientLocked();
        g_client->SetApplicationId(g_application_id);
    } catch (...) {
        __android_log_print(ANDROID_LOG_WARN, kLogTag, "nativeInit ignored exception");
    }
}

extern "C" JNIEXPORT void JNICALL
Java_com_sonix_discordrpc_DiscordRpcPlugin_nativeUpdatePresence(
    JNIEnv* env,
    jclass /*clazz*/,
    jstring jTitle,
    jstring jArtist,
    jstring jThumbnail,
    jdouble durationSec,
    jdouble positionSec,
    jboolean isPlaying
) {
    std::string title = jstringToStdString(env, jTitle);
    std::string artist = jstringToStdString(env, jArtist);
    std::string thumbnail = jstringToStdString(env, jThumbnail);

    std::lock_guard<std::mutex> lock(g_mutex);
    try {
        ensureClientLocked();

        if (!isPlaying || title.empty()) {
            g_presence_active.store(false);
            g_client->ClearRichPresence();
            return;
        }

        discordpp::Activity activity;
        activity.SetType(discordpp::ActivityTypes::Listening);
        activity.SetStatusDisplayType(discordpp::StatusDisplayTypes::Details);
        activity.SetDetails(truncateUtf8Safe(title, 128));

        std::string stateText = artist.empty() ? "by Unknown Artist" : ("by " + artist);
        activity.SetState(truncateUtf8Safe(stateText, 128));

        discordpp::ActivityAssets assets;
        if (thumbnail.rfind("https://", 0) == 0 || thumbnail.rfind("http://", 0) == 0) {
            assets.SetLargeImage(thumbnail);
        }
        assets.SetLargeText("Sonix Music Player");
        activity.SetAssets(assets);

        if (durationSec > 0.0) {
            const auto nowSec = static_cast<uint64_t>(
                std::chrono::duration_cast<std::chrono::seconds>(
                    std::chrono::system_clock::now().time_since_epoch()
                ).count()
            );
            const double clampedPos = std::max(0.0, std::min(positionSec, durationSec));
            const uint64_t posU = static_cast<uint64_t>(clampedPos);
            const uint64_t startEpoch = nowSec > posU ? (nowSec - posU) : nowSec;
            const uint64_t remaining = static_cast<uint64_t>(std::max(1.0, durationSec - clampedPos));
            const uint64_t endEpoch = nowSec + remaining;

            discordpp::ActivityTimestamps timestamps;
            timestamps.SetStart(startEpoch);
            timestamps.SetEnd(endEpoch);
            activity.SetTimestamps(timestamps);
        }

        g_presence_active.store(true);
        g_client->UpdateRichPresence(
            std::move(activity),
            [](discordpp::ClientResult result) {
                if (!result.Successful()) {
                    __android_log_print(
                        ANDROID_LOG_DEBUG,
                        kLogTag,
                        "UpdateRichPresence did not complete (Discord app may be closed)"
                    );
                }
            }
        );
    } catch (...) {
        __android_log_print(ANDROID_LOG_WARN, kLogTag, "nativeUpdatePresence ignored exception");
    }
}

extern "C" JNIEXPORT void JNICALL
Java_com_sonix_discordrpc_DiscordRpcPlugin_nativeClearPresence(
    JNIEnv* /*env*/,
    jclass /*clazz*/
) {
    std::lock_guard<std::mutex> lock(g_mutex);
    try {
        g_presence_active.store(false);
        if (g_client) {
            g_client->ClearRichPresence();
        }
    } catch (...) {
        __android_log_print(ANDROID_LOG_WARN, kLogTag, "nativeClearPresence ignored exception");
    }
}

extern "C" JNIEXPORT void JNICALL
Java_com_sonix_discordrpc_DiscordRpcPlugin_nativeShutdown(
    JNIEnv* /*env*/,
    jclass /*clazz*/
) {
    {
        std::lock_guard<std::mutex> lock(g_mutex);
        g_presence_active.store(false);
        g_thread_running.store(false);
        if (g_client) {
            try {
                g_client->ClearRichPresence();
            } catch (...) {
            }
        }
    }
    if (g_callback_thread.joinable()) {
        g_callback_thread.join();
    }
    std::lock_guard<std::mutex> lock(g_mutex);
    g_client.reset();
}
