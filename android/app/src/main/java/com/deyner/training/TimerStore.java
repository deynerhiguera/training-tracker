package com.deyner.training;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import androidx.core.app.NotificationCompat;

/** The rest timer lives here (not in the web page), so it survives leaving or closing the app. */
final class TimerStore {

    static final String ACTION_FIRE = "com.deyner.training.TIMER_FIRE";
    static final String ACTION_ADD = "com.deyner.training.TIMER_ADD";
    static final String ACTION_STOP = "com.deyner.training.TIMER_STOP";

    static final int ID_COUNTDOWN = 1;
    static final int ID_DONE = 2;
    private static final String CH_COUNTDOWN = "rest_countdown";
    private static final String CH_DONE = "rest_done";

    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("rest_timer", Context.MODE_PRIVATE);
    }

    static void start(Context c, long endAt, String label) {
        stopRinging(c);
        prefs(c).edit().putLong("endAt", endAt).putString("label", label).apply();

        AlarmManager alarms = c.getSystemService(AlarmManager.class);
        PendingIntent fire = broadcast(c, ACTION_FIRE);
        if (Build.VERSION.SDK_INT < 31 || alarms.canScheduleExactAlarms()) {
            alarms.setAlarmClock(new AlarmManager.AlarmClockInfo(endAt, openApp(c)), fire);
        } else {
            alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, endAt, fire);
        }
        showCountdown(c, endAt, label);
    }

    static void add(Context c, long ms) {
        long endAt = prefs(c).getLong("endAt", 0);
        if (endAt > System.currentTimeMillis()) start(c, endAt + ms, prefs(c).getString("label", ""));
    }

    static void cancel(Context c) {
        c.getSystemService(AlarmManager.class).cancel(broadcast(c, ACTION_FIRE));
        prefs(c).edit().remove("endAt").remove("label").apply();
        manager(c).cancel(ID_COUNTDOWN);
        stopRinging(c);
    }

    static void stopRinging(Context c) {
        c.stopService(new Intent(c, AlarmSoundService.class));
        manager(c).cancel(ID_DONE);
    }

    static Notification doneNotification(Context c, String label, boolean ringing) {
        channels(c);
        NotificationCompat.Builder b = new NotificationCompat.Builder(c, CH_DONE)
            .setSmallIcon(R.drawable.ic_stat_timer)
            .setContentTitle("Rest over, go!")
            .setContentText(label)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setContentIntent(openApp(c))
            .setAutoCancel(true);
        if (ringing) {
            b.addAction(0, "Stop", broadcast(c, ACTION_STOP)).setDeleteIntent(broadcast(c, ACTION_STOP));
        }
        return b.build();
    }

    static NotificationManager manager(Context c) {
        return c.getSystemService(NotificationManager.class);
    }

    private static void showCountdown(Context c, long endAt, String label) {
        channels(c);
        Notification n = new NotificationCompat.Builder(c, CH_COUNTDOWN)
            .setSmallIcon(R.drawable.ic_stat_timer)
            .setContentTitle("Resting")
            .setContentText(label)
            .setWhen(endAt)
            .setShowWhen(true)
            .setUsesChronometer(true)
            .setChronometerCountDown(true)
            .setTimeoutAfter(Math.max(1000, endAt - System.currentTimeMillis()))
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setCategory(NotificationCompat.CATEGORY_STOPWATCH)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setContentIntent(openApp(c))
            .addAction(0, "+30 s", broadcast(c, ACTION_ADD))
            .addAction(0, "Stop", broadcast(c, ACTION_STOP))
            .build();
        manager(c).notify(ID_COUNTDOWN, n);
    }

    /** Both channels are silent: the service plays the sound, so it can be loud and configurable. */
    private static void channels(Context c) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationChannel countdown = new NotificationChannel(CH_COUNTDOWN, "Rest countdown", NotificationManager.IMPORTANCE_DEFAULT);
        NotificationChannel done = new NotificationChannel(CH_DONE, "Rest over", NotificationManager.IMPORTANCE_HIGH);
        for (NotificationChannel ch : new NotificationChannel[] { countdown, done }) {
            ch.setSound(null, null);
            ch.enableVibration(false);
            manager(c).createNotificationChannel(ch);
        }
    }

    private static PendingIntent broadcast(Context c, String action) {
        Intent i = new Intent(c, TimerReceiver.class).setAction(action);
        return PendingIntent.getBroadcast(c, 0, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static PendingIntent openApp(Context c) {
        Intent i = new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(c, 0, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private TimerStore() {}
}
