package com.autoroller.account;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Servicio en primer plano (Android Foreground Service) que monitorea Gmail IMAP
 * y dispara notificaciones en la bandeja del teléfono con botón "Copiar" directo.
 */
public class EmailMonitorService extends Service {

    public static final String CHANNEL_MONITOR = "autoroller_monitor_status";
    public static final String CHANNEL_ALERTS = "autoroller_new_mail_alerts";
    private static final int FOREGROUND_ID = 1001;

    private static final String PREFS_NAME = "autoroller_imap_prefs";
    private static final String KEY_LAST_UID = "last_notified_uid";
    private static final String KEY_ARRIVED_QUEUE = "bg_arrived_emails_json";

    private ScheduledExecutorService scheduler;
    private volatile boolean polling = false;

    @Override
    public void onCreate() {
        super.onCreate();
        ensureChannels(this);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        ensureChannels(this);

        String email = GmailImapPlugin.getEffectiveEmail(this);
        Notification statusNotif = buildStatusNotification(email);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(FOREGROUND_ID, statusNotif, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
        } else {
            startForeground(FOREGROUND_ID, statusNotif);
        }

        startPollingLoop();
        return START_STICKY;
    }

    private void startPollingLoop() {
        if (scheduler != null && !scheduler.isShutdown()) {
            scheduler.shutdownNow();
        }
        int intervalSec = Math.max(10, GmailImapPlugin.getRefreshSeconds(this));
        scheduler = Executors.newSingleThreadScheduledExecutor();
        scheduler.scheduleWithFixedDelay(this::checkInboxOnce, 2, intervalSec, TimeUnit.SECONDS);
    }

    private void checkInboxOnce() {
        if (polling) return;
        polling = true;
        try {
            String email = GmailImapPlugin.getEffectiveEmail(this);
            String pass = GmailImapPlugin.getEffectivePassword(this);
            if (email.isEmpty() || pass.isEmpty()) return;

            ImapClient.InboxResult inbox = ImapClient.fetchInboxList(
                LocalDefaults.IMAP_HOST,
                LocalDefaults.IMAP_PORT,
                email,
                pass,
                15
            );
            if (inbox.messages == null || inbox.messages.isEmpty()) return;

            SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            long lastSeenUid = prefs.getLong(KEY_LAST_UID, -1L);

            long newestUid = lastSeenUid;
            for (ImapClient.MailSummary m : inbox.messages) {
                if (m.uid > newestUid) newestUid = m.uid;
            }

            // Primera vez: solo registrar el último UID sin spamear correos antiguos
            if (lastSeenUid == -1L) {
                prefs.edit().putLong(KEY_LAST_UID, newestUid).apply();
                return;
            }

            List<ImapClient.MailSummary> arrived = new ArrayList<>();
            for (ImapClient.MailSummary m : inbox.messages) {
                if (m.uid > lastSeenUid) {
                    arrived.add(m);
                }
            }

            if (!arrived.isEmpty()) {
                Collections.sort(arrived, (a, b) -> Long.compare(a.uid, b.uid));
                for (ImapClient.MailSummary msg : arrived) {
                    showIncomingEmailNotification(this, msg.uid, msg.code, msg.to, msg.from, msg.subject);
                    recordArrivedForSync(msg);
                }
                prefs.edit().putLong(KEY_LAST_UID, newestUid).apply();
            }
        } catch (Exception ignored) {
            // Reintenta silenciosamente en el siguiente ciclo si no hay red
        } finally {
            polling = false;
        }
    }

    private void recordArrivedForSync(ImapClient.MailSummary msg) {
        try {
            SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
            String raw = prefs.getString(KEY_ARRIVED_QUEUE, "[]");
            JSONArray arr = new JSONArray(raw);
            JSONObject obj = new JSONObject();
            obj.put("uid", msg.uid);
            obj.put("to", msg.to != null ? msg.to : "");
            obj.put("subject", msg.subject != null ? msg.subject : "");
            obj.put("date", msg.date != null ? msg.date : "");
            obj.put("code", msg.code != null ? msg.code : JSONObject.NULL);
            arr.put(obj);
            // Limitar cola a últimos 100
            while (arr.length() > 100) {
                arr.remove(0);
            }
            prefs.edit().putString(KEY_ARRIVED_QUEUE, arr.toString()).apply();
        } catch (Exception ignored) {
        }
    }

    public static void ensureChannels(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        NotificationChannel statusChannel = new NotificationChannel(
            CHANNEL_MONITOR,
            "Monitor de correos en segundo plano",
            NotificationManager.IMPORTANCE_LOW
        );
        statusChannel.setDescription("Mantiene activa la lectura automática de correos entrantes.");
        statusChannel.setShowBadge(false);
        nm.createNotificationChannel(statusChannel);

        NotificationChannel alertChannel = new NotificationChannel(
            CHANNEL_ALERTS,
            "Códigos y correos entrantes",
            NotificationManager.IMPORTANCE_HIGH
        );
        alertChannel.setDescription("Notificaciones al llegar correos con botón rápido para copiar el código.");
        alertChannel.enableVibration(true);
        nm.createNotificationChannel(alertChannel);
    }

    private Notification buildStatusNotification(String email) {
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent openPi = PendingIntent.getActivity(
            this,
            0,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        String subtitle = !email.isEmpty() ? ("Escuchando: " + email) : "Configura tu correo en Ajustes";
        return new NotificationCompat.Builder(this, CHANNEL_MONITOR)
            .setSmallIcon(android.R.drawable.ic_dialog_email)
            .setContentTitle("Auto Roller · Monitor Gmail activo")
            .setContentText(subtitle)
            .setOngoing(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(openPi)
            .build();
    }

    public static void showIncomingEmailNotification(
        Context context,
        long uid,
        String code,
        String toEmail,
        String from,
        String subject
    ) {
        ensureChannels(context);
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        int notifId = 2000 + (int) (Math.abs(uid) % 50000);

        Intent openIntent = new Intent(context, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent openPi = PendingIntent.getActivity(
            context,
            notifId,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        boolean hasCode = code != null && !code.trim().isEmpty();
        String title = hasCode
            ? ("🔑 Código: " + code.trim())
            : ("📧 " + (subject != null && !subject.isEmpty() ? subject : "Nuevo correo recibido"));

        StringBuilder body = new StringBuilder();
        if (toEmail != null && !toEmail.isEmpty()) {
            body.append("Para: ").append(toEmail);
        }
        if (subject != null && !subject.isEmpty() && hasCode) {
            if (body.length() > 0) body.append("\n");
            body.append(subject);
        } else if (from != null && !from.isEmpty()) {
            if (body.length() > 0) body.append("\n");
            body.append("De: ").append(from);
        }

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL_ALERTS)
            .setSmallIcon(android.R.drawable.ic_dialog_email)
            .setContentTitle(title)
            .setContentText(body.toString())
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body.toString()))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setDefaults(NotificationCompat.DEFAULT_ALL)
            .setAutoCancel(true)
            .setContentIntent(openPi);

        // Botón principal en la bandeja del teléfono: COPIAR CÓDIGO (o COPIAR CORREO)
        if (hasCode) {
            Intent copyCodeIntent = new Intent(context, CopyCodeReceiver.class);
            copyCodeIntent.setAction(CopyCodeReceiver.ACTION_COPY_TEXT);
            copyCodeIntent.putExtra(CopyCodeReceiver.EXTRA_TEXT, code.trim());
            copyCodeIntent.putExtra(CopyCodeReceiver.EXTRA_LABEL, "Código copiado");
            copyCodeIntent.putExtra(CopyCodeReceiver.EXTRA_NOTIFICATION_ID, notifId);
            PendingIntent copyCodePi = PendingIntent.getBroadcast(
                context,
                notifId * 2,
                copyCodeIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );
            builder.addAction(android.R.drawable.ic_menu_save, "📋 Copiar código", copyCodePi);
        }

        if (toEmail != null && !toEmail.trim().isEmpty()) {
            Intent copyEmailIntent = new Intent(context, CopyCodeReceiver.class);
            copyEmailIntent.setAction(CopyCodeReceiver.ACTION_COPY_TEXT);
            copyEmailIntent.putExtra(CopyCodeReceiver.EXTRA_TEXT, toEmail.trim());
            copyEmailIntent.putExtra(CopyCodeReceiver.EXTRA_LABEL, "Correo copiado");
            copyEmailIntent.putExtra(CopyCodeReceiver.EXTRA_NOTIFICATION_ID, notifId);
            PendingIntent copyEmailPi = PendingIntent.getBroadcast(
                context,
                notifId * 2 + 1,
                copyEmailIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
            );
            builder.addAction(
                android.R.drawable.ic_menu_send,
                hasCode ? "Copiar correo" : "📋 Copiar correo",
                copyEmailPi
            );
        }

        nm.notify(notifId, builder.build());
    }

    @Override
    public void onDestroy() {
        if (scheduler != null) {
            scheduler.shutdownNow();
        }
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
