package com.autoroller.account;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.ServerPath;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(GmailImapPlugin.class);
        registerPlugin(OtaUpdaterPlugin.class);
        super.onCreate(savedInstanceState);

        EmailMonitorService.ensureChannels(this);
        if (GmailImapPlugin.isMonitorEnabled(this) && GmailImapPlugin.hasNotificationPermission(this)) {
            GmailImapPlugin.startMonitorService(this);
        }
    }

    @Override
    protected void load() {
        String savedOtaPath = OtaUpdaterPlugin.getSavedBundlePath(this);
        if (savedOtaPath != null) {
            bridgeBuilder.setServerPath(new ServerPath(ServerPath.PathType.BASE_PATH, savedOtaPath));
        }
        super.load();
    }
}
