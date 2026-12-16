package com.deyner.training;

import android.app.Service;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.media.AudioDeviceInfo;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.VibrationEffect;
import android.os.Vibrator;
import androidx.core.app.ServiceCompat;

/** Rings on the alarm volume for a few seconds, then leaves a quiet "Rest over" notification. */
public class AlarmSoundService extends Service {

    private final Handler handler = new Handler(Looper.getMainLooper());
    private MediaPlayer player;
    private AudioManager audio;
    private AudioFocusRequest focus;
    private int previousVolume = -1;

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        SharedPreferences p = TimerStore.prefs(this);
        String label = p.getString("label", "");
        int type = Build.VERSION.SDK_INT >= 29 ? ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK : 0;
        ServiceCompat.startForeground(this, TimerStore.ID_DONE, TimerStore.doneNotification(this, label, true), type);

        release();
        play(p);
        if (p.getBoolean("vibrate", true)) vibrate();

        handler.postDelayed(() -> {
            release();
            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_DETACH);
            TimerStore.manager(this).notify(TimerStore.ID_DONE, TimerStore.doneNotification(this, label, false));
            stopSelf();
        }, p.getInt("duration", 10) * 1000L);
        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        release();
        super.onDestroy();
    }

    private void play(SharedPreferences p) {
        audio = getSystemService(AudioManager.class);
        AudioAttributes attrs = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ALARM)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build();
        if (Build.VERSION.SDK_INT >= 26) {
            focus = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK).setAudioAttributes(attrs).build();
            audio.requestAudioFocus(focus);
        }
        // Raise the alarm volume only for the speaker: never blast headphones.
        if (!headphones()) {
            int max = audio.getStreamMaxVolume(AudioManager.STREAM_ALARM);
            int wanted = Math.max(1, Math.round(max * p.getInt("volume", 100) / 100f));
            try {
                previousVolume = audio.getStreamVolume(AudioManager.STREAM_ALARM);
                audio.setStreamVolume(AudioManager.STREAM_ALARM, wanted, 0);
            } catch (SecurityException e) {
                previousVolume = -1; // Do Not Disturb can block this
            }
        }

        String chosen = p.getString("soundUri", "");
        Uri fallback = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
        if (!start(chosen.isEmpty() ? fallback : Uri.parse(chosen), attrs)) start(fallback, attrs);
    }

    private boolean start(Uri uri, AudioAttributes attrs) {
        MediaPlayer mp = new MediaPlayer();
        try {
            mp.setAudioAttributes(attrs);
            mp.setDataSource(this, uri);
            mp.setLooping(true);
            mp.prepare();
            mp.start();
            player = mp;
            return true;
        } catch (Exception e) {
            mp.release();
            return false;
        }
    }

    private boolean headphones() {
        for (AudioDeviceInfo d : audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) {
            int t = d.getType();
            if (t == AudioDeviceInfo.TYPE_WIRED_HEADPHONES || t == AudioDeviceInfo.TYPE_WIRED_HEADSET ||
                t == AudioDeviceInfo.TYPE_USB_HEADSET || t == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP) return true;
        }
        return false;
    }

    @SuppressWarnings("deprecation")
    private void vibrate() {
        Vibrator v = getSystemService(Vibrator.class);
        if (v == null) return;
        long[] pattern = { 0, 600, 300 };
        AudioAttributes alarm = new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).build();
        if (Build.VERSION.SDK_INT >= 26) v.vibrate(VibrationEffect.createWaveform(pattern, 0), alarm);
        else v.vibrate(pattern, 0, alarm);
    }

    private void release() {
        handler.removeCallbacksAndMessages(null);
        if (player != null) {
            player.release();
            player = null;
        }
        Vibrator v = getSystemService(Vibrator.class);
        if (v != null) v.cancel();
        if (audio != null) {
            if (previousVolume >= 0) audio.setStreamVolume(AudioManager.STREAM_ALARM, previousVolume, 0);
            if (focus != null && Build.VERSION.SDK_INT >= 26) audio.abandonAudioFocusRequest(focus);
        }
        previousVolume = -1;
        focus = null;
    }
}
