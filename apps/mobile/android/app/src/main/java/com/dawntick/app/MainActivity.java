package com.dawntick.app;

import android.content.pm.PackageInfo;
import android.os.Build;
import android.os.Bundle;

import com.dawntick.app.adapt.AdaptUploadPlugin;
import com.dawntick.app.ai.AiStreamPlugin;
import com.dawntick.app.calendar.SystemCalendarPlugin;
import com.dawntick.app.diag.NativeLog;
import com.dawntick.app.install.ApkInstallerPlugin;
import com.dawntick.app.lan.LanSyncPlugin;
import com.dawntick.app.lan.McpAccessPlugin;
import com.dawntick.app.quick.QuickActions;
import com.dawntick.app.quick.QuickActionsPlugin;
import com.dawntick.app.reminder.ReminderActionsPlugin;
import com.dawntick.app.school.SchoolWindowPlugin;
import com.dawntick.app.secret.SecretStorePlugin;
import com.dawntick.app.session.ClassSessionPlugin;
import com.dawntick.app.share.FileSharePlugin;
import com.dawntick.app.share.ShareIntent;
import com.dawntick.app.share.ShareTargetPlugin;
import com.dawntick.app.system.SystemActionsPlugin;
import com.dawntick.app.widget.WidgetPinPlugin;
import com.dawntick.app.widget.WidgetRefreshPlugin;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    /** 启动自检用的插件名，与下面 registerPlugin 的顺序一一对应。 */
    private static final String[] PLUGIN_NAMES = {
        "WidgetRefresh",
        "SchoolWindow",
        "DawnTickWidget",
        "SystemActions",
        "ApkInstaller",
        "FileShare",
        "LanSync",
        "ReminderActions",
        "SecretStore",
        "AiStream",
        "QuickActions",
        "ClassSession",
        "ShareTarget",
        "SystemCalendar",
        "AdaptUpload",
        "McpAccess",
    };

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(WidgetRefreshPlugin.class);
        registerPlugin(SchoolWindowPlugin.class);
        registerPlugin(WidgetPinPlugin.class);
        registerPlugin(SystemActionsPlugin.class);
        // I-03 自动更新、I-12 导出：交给系统安装器 / 分享面板，Web 侧接线在后续批次
        registerPlugin(ApkInstallerPlugin.class);
        registerPlugin(FileSharePlugin.class);
        // I-14 局域网同步：安卓作为服务端时起本机 HTTP 监听，鉴权与数据都在 Web 层
        registerPlugin(LanSyncPlugin.class);
        // R-07 提醒动作：提醒投递、通知按钮与贪睡/完成/勿扰
        registerPlugin(ReminderActionsPlugin.class);
        // WebDAV 密码：AndroidKeyStore AES-GCM 加解密（Web 侧封 `enc:v1:` 信封）
        registerPlugin(SecretStorePlugin.class);
        // AI 助手：SSE 流式回复（CapacitorHttp 会整段缓冲）
        registerPlugin(AiStreamPlugin.class);
        // 图标快捷方式与快捷设置磁贴：把动作交给 Web 层
        registerPlugin(QuickActionsPlugin.class);
        // 上课自动静音与进度通知
        registerPlugin(ClassSessionPlugin.class);
        // 从其他应用分享来的文件与文字
        registerPlugin(ShareTargetPlugin.class);
        // 课程与考试写进系统日历里的「晓刻」日历
        registerPlugin(SystemCalendarPlugin.class);
        // 学校适配信息的提交
        registerPlugin(AdaptUploadPlugin.class);
        registerPlugin(McpAccessPlugin.class);
        // 进程被回收后重建时，系统会带回最初的 Intent：快捷入口与分享都已处理过，去掉
        if (savedInstanceState != null) {
            getIntent().removeExtra(QuickActions.EXTRA_ACTION);
            ShareIntent.discard(getIntent());
        }
        super.onCreate(savedInstanceState);
        logStartupSelfCheck();
    }

    /**
     * 启动自检：把版本与插件注册结果写进 `filesDir/diag/native.log`。
     *
     * 真机上「自定义插件整体没注册」和「某个方法调用失败」表现不同，
     * 有了这条基线日志，配合 openExternal / SchoolWindow / WidgetStore 的日志就能分清是哪一类。
     * 自检本身失败不能影响启动，所以吞掉所有异常并记录。
     */
    private void logStartupSelfCheck() {
        try {
            PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), 0);
            long versionCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                    ? info.getLongVersionCode()
                    : info.versionCode;
            NativeLog.info(
                    this,
                    "app",
                    "MainActivity 应用已启动 version=" + info.versionName + " versionCode=" + versionCode
                            + " sdk=" + Build.VERSION.SDK_INT
            );
            Bridge bridge = getBridge();
            if (bridge == null) {
                NativeLog.warn(this, "app", "MainActivity Bridge 为空，已跳过插件自检");
                return;
            }
            StringBuilder ready = new StringBuilder();
            StringBuilder missing = new StringBuilder();
            for (String name : PLUGIN_NAMES) {
                if (bridge.getPlugin(name) == null) {
                    if (missing.length() > 0) missing.append(',');
                    missing.append(name);
                } else {
                    if (ready.length() > 0) ready.append(',');
                    ready.append(name);
                }
            }
            if (missing.length() == 0) {
                NativeLog.debug(this, "app", "MainActivity 插件自检通过 ready=" + ready);
            } else {
                // 缺插件时对应功能在界面上全部失效
                NativeLog.error(this, "app", "MainActivity 插件未注册 missing=" + missing + " ready=" + ready);
            }
        } catch (Throwable error) {
            NativeLog.warn(this, "app", "MainActivity 启动自检失败", error);
        }
    }
}
