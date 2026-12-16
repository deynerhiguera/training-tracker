package com.deyner.training;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.media.Ringtone;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.activity.result.ActivityResult;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

@CapacitorPlugin(
    name = "RestTimer",
    permissions = @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS })
)
public class RestTimerPlugin extends Plugin {

    @PluginMethod
    public void start(PluginCall call) {
        int seconds = call.getInt("seconds", 90);
        TimerStore.start(getContext(), System.currentTimeMillis() + seconds * 1000L, call.getString("label", ""));
        call.resolve(state());
    }

    @PluginMethod
    public void stop(PluginCall call) {
        TimerStore.cancel(getContext());
        call.resolve(state());
    }

    @PluginMethod
    public void getState(PluginCall call) {
        call.resolve(state());
    }

    @PluginMethod
    public void saveSettings(PluginCall call) {
        SharedPreferences.Editor e = TimerStore.prefs(getContext()).edit();
        if (call.getInt("volume") != null) e.putInt("volume", Math.max(10, Math.min(100, call.getInt("volume"))));
        if (call.getInt("duration") != null) e.putInt("duration", Math.max(2, Math.min(60, call.getInt("duration"))));
        if (call.getBoolean("vibrate") != null) e.putBoolean("vibrate", call.getBoolean("vibrate"));
        e.apply();
        call.resolve(state());
    }

    @PluginMethod
    public void test(PluginCall call) {
        TimerStore.stopRinging(getContext());
        TimerStore.prefs(getContext()).edit().putString("label", "Sound test").apply();
        ContextCompat.startForegroundService(getContext(), new Intent(getContext(), AlarmSoundService.class));
        call.resolve();
    }

    @PluginMethod
    public void askPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 33 && !notificationsOn()) requestPermissionForAlias("notifications", call, "permissionDone");
        else call.resolve(state());
    }

    @PermissionCallback
    private void permissionDone(PluginCall call) {
        call.resolve(state());
    }

    /** For when Android no longer shows the permission dialog (denied before, or turned off). */
    @PluginMethod
    public void openSettings(PluginCall call) {
        String pkg = getContext().getPackageName();
        Intent i = Build.VERSION.SDK_INT >= 26
            ? new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, pkg)
            : new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", pkg, null));
        getActivity().startActivity(i);
        call.resolve();
    }

    @PluginMethod
    public void pickSound(PluginCall call) {
        String chosen = TimerStore.prefs(getContext()).getString("soundUri", "");
        Uri current = chosen.isEmpty() ? RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM) : Uri.parse(chosen);
        Intent i = new Intent(RingtoneManager.ACTION_RINGTONE_PICKER)
            .putExtra(RingtoneManager.EXTRA_RINGTONE_TYPE, RingtoneManager.TYPE_ALL)
            .putExtra(RingtoneManager.EXTRA_RINGTONE_TITLE, "Rest timer sound")
            .putExtra(RingtoneManager.EXTRA_RINGTONE_SHOW_SILENT, false)
            .putExtra(RingtoneManager.EXTRA_RINGTONE_EXISTING_URI, current);
        startActivityForResult(call, i, "soundPicked");
    }

    @ActivityCallback
    @SuppressWarnings("deprecation")
    private void soundPicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() == Activity.RESULT_OK && result.getData() != null) {
            Uri uri = result.getData().getParcelableExtra(RingtoneManager.EXTRA_RINGTONE_PICKED_URI);
            if (uri != null) TimerStore.prefs(getContext()).edit().putString("soundUri", uri.toString()).apply();
        }
        call.resolve(state());
    }

    private boolean notificationsOn() {
        return NotificationManagerCompat.from(getContext()).areNotificationsEnabled();
    }

    private JSObject state() {
        SharedPreferences p = TimerStore.prefs(getContext());
        String chosen = p.getString("soundUri", "");
        String name = "Default alarm";
        if (!chosen.isEmpty()) {
            Ringtone r = RingtoneManager.getRingtone(getContext(), Uri.parse(chosen));
            if (r != null) name = r.getTitle(getContext());
        }
        JSObject o = new JSObject();
        o.put("endAt", p.getLong("endAt", 0));
        o.put("volume", p.getInt("volume", 100));
        o.put("duration", p.getInt("duration", 10));
        o.put("vibrate", p.getBoolean("vibrate", true));
        o.put("soundName", name);
        o.put("notifications", notificationsOn());
        return o;
    }
}
