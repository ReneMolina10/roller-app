package com.autoroller.account;

import android.app.NotificationManager;
import android.content.BroadcastReceiver;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.widget.Toast;

/**
 * Receptor para el botón "Copiar" directamente en la bandeja de notificaciones de Android.
 */
public class CopyCodeReceiver extends BroadcastReceiver {

    public static final String ACTION_COPY_TEXT = "com.autoroller.account.ACTION_COPY_TEXT";
    public static final String EXTRA_TEXT = "copy_text";
    public static final String EXTRA_LABEL = "copy_label";
    public static final String EXTRA_NOTIFICATION_ID = "notification_id";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || !ACTION_COPY_TEXT.equals(intent.getAction())) {
            return;
        }

        String text = intent.getStringExtra(EXTRA_TEXT);
        String label = intent.getStringExtra(EXTRA_LABEL);
        int notifId = intent.getIntExtra(EXTRA_NOTIFICATION_ID, -1);

        if (text != null && !text.isEmpty()) {
            ClipboardManager clipboard = (ClipboardManager) context.getSystemService(Context.CLIPBOARD_SERVICE);
            if (clipboard != null) {
                ClipData clip = ClipData.newPlainText(label != null ? label : "Auto Roller", text);
                clipboard.setPrimaryClip(clip);
            }
            String msg = (label != null && !label.isEmpty() ? label : "Copiado") + ": " + text;
            Toast.makeText(context.getApplicationContext(), msg, Toast.LENGTH_SHORT).show();
        }

        if (notifId != -1) {
            NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.cancel(notifId);
            }
        }
    }
}
