package com.deyner.training;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import androidx.core.content.ContextCompat;

public class TimerReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent.getAction();
        if (TimerStore.ACTION_ADD.equals(action)) {
            TimerStore.add(context, 30_000);
        } else if (TimerStore.ACTION_STOP.equals(action)) {
            TimerStore.cancel(context);
        } else if (TimerStore.ACTION_FIRE.equals(action)) {
            String label = TimerStore.prefs(context).getString("label", "");
            TimerStore.prefs(context).edit().remove("endAt").apply();
            TimerStore.manager(context).cancel(TimerStore.ID_COUNTDOWN);
            try {
                ContextCompat.startForegroundService(context, new Intent(context, AlarmSoundService.class));
            } catch (RuntimeException e) {
                TimerStore.manager(context).notify(TimerStore.ID_DONE, TimerStore.doneNotification(context, label, false));
            }
        }
    }
}
