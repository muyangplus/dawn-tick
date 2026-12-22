package com.dawntick.app.school

import android.annotation.SuppressLint
import android.app.Activity
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.os.Message
import android.webkit.ConsoleMessage
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import com.dawntick.app.R
import com.dawntick.app.diag.NativeLog
import org.json.JSONObject

/** 应用内教务窗口：用户自行登录并打开课表页，页面右下角的「导入到晓刻」把内容交回 Web 层。 */
class SchoolWebActivity : AppCompatActivity() {
    private lateinit var webView: WebView

    /** 承接 target=_blank 的临时 WebView：不显示，只用来拿到新窗口要打开的地址。 */
    private var popup: WebView? = null

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        title = getString(R.string.school_window_title)
        val url = intent.getStringExtra("url").orEmpty()
        NativeLog.debug(
            this,
            "import",
            "SchoolWebActivity.onCreate 创建教务窗口 url=${NativeLog.redactUrl(url)} length=${url.length}",
        )
        if (url.isEmpty()) {
            NativeLog.error(this, "import", "SchoolWebActivity.onCreate 缺少 url，窗口已关闭")
            finish()
            return
        }

        webView = WebView(this)
        webView.setBackgroundColor(Color.WHITE)
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            setSupportMultipleWindows(true)
            javaScriptCanOpenWindowsAutomatically = true
            loadWithOverviewMode = true
            useWideViewPort = true
            builtInZoomControls = true
            displayZoomControls = false
            cacheMode = WebSettings.LOAD_DEFAULT
        }
        webView.addJavascriptInterface(Bridge(), "DawnTickImport")
        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                return !isAllowedNavigation(request.url)
            }

            override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
                NativeLog.debug(
                    this@SchoolWebActivity,
                    "import",
                    "SchoolWebActivity.onPageStarted 开始加载 url=${NativeLog.redactUrl(url)}",
                )
            }

            override fun onPageFinished(view: WebView, loadedUrl: String?) {
                NativeLog.debug(
                    this@SchoolWebActivity,
                    "import",
                    "SchoolWebActivity.onPageFinished 加载完成 url=${NativeLog.redactUrl(loadedUrl)}",
                )
                // 注入脚本自带 window.__dtImportReady 守卫，重复注入不会叠加按钮。
                view.evaluateJavascript(injection(), null)
            }

            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                // 主框架加载失败用户看到的是错误页；子资源失败多半不影响课表页，只记 warn
                val message = "SchoolWebActivity.onReceivedError 加载失败 code=${error.errorCode} " +
                    "desc=${error.description} mainFrame=${request.isForMainFrame} " +
                    "url=${NativeLog.redactUrl(request.url?.toString())}"
                if (request.isForMainFrame) {
                    NativeLog.error(this@SchoolWebActivity, "import", message)
                } else {
                    NativeLog.warn(this@SchoolWebActivity, "import", message)
                }
            }
        }
        webView.webChromeClient = object : WebChromeClient() {
            override fun onConsoleMessage(message: ConsoleMessage): Boolean {
                // 页面脚本报错是「按钮没反应」的常见原因；只记 ERROR，避免日志被埋点刷满。
                // 教务页自己的脚本错误不等于晓刻失败，记 warn。
                if (message.messageLevel() == ConsoleMessage.MessageLevel.ERROR) {
                    NativeLog.warn(
                        this@SchoolWebActivity,
                        "import",
                        "SchoolWebActivity 教务页控制台报错 message=${message.message()} " +
                            "source=${NativeLog.redactUrl(message.sourceId())} line=${message.lineNumber()}",
                    )
                }
                return false
            }

            override fun onCreateWindow(
                view: WebView,
                isDialog: Boolean,
                isUserGesture: Boolean,
                resultMsg: Message,
            ): Boolean {
                // 教务菜单多用 window.open/target=_blank 打开子页面，默认会被静默拒绝。
                // 改为在当前 WebView 内跳转，登录会话与「导入到晓刻」按钮都保留。
                val transport = resultMsg.obj as? WebView.WebViewTransport
                if (transport == null) {
                    NativeLog.warn(
                        this@SchoolWebActivity,
                        "import",
                        "SchoolWebActivity.onCreateWindow 缺少 WebViewTransport，新窗口已忽略",
                    )
                    return false
                }
                transport.webView = createPopup()
                resultMsg.sendToTarget()
                return true
            }
        }
        setContentView(webView)
        onBackPressedDispatcher.addCallback(
            this,
            object : OnBackPressedCallback(true) {
                override fun handleOnBackPressed() {
                    // 先回退网页历史，退到底再关闭窗口。
                    if (webView.canGoBack()) {
                        webView.goBack()
                    } else {
                        finish()
                    }
                }
            },
        )
        webView.loadUrl(url)
    }

    /** 只放行 http/https；自定义 scheme、intent:// 等一律不加载。主窗口与新窗口共用。 */
    private fun isAllowedNavigation(target: Uri): Boolean {
        val scheme = target.scheme?.lowercase()
        if (scheme == "http" || scheme == "https") return true
        NativeLog.warn(
            this,
            "import",
            "SchoolWebActivity 已拦截非 http(s) 跳转 scheme=${scheme ?: "(无)"} " +
                "url=${NativeLog.redactUrl(target.toString())}",
        )
        return false
    }

    /**
     * 建一个临时 WebView 接住新窗口：第一个 http(s) 地址转给主窗口，随后销毁自己。
     * 不挂 JS 接口，也不加进布局。
     */
    @SuppressLint("SetJavaScriptEnabled")
    private fun createPopup(): WebView {
        closePopup()
        val child = WebView(this)
        popup = child
        // 有的页面先打开空白窗口，再由脚本写入地址
        child.settings.javaScriptEnabled = true
        child.webViewClient = object : WebViewClient() {
            private var forwarded = false

            private fun forward(target: Uri) {
                if (forwarded || !isAllowedNavigation(target)) return
                forwarded = true
                val url = target.toString()
                child.stopLoading()
                // 不能在自己的回调里销毁自己，放到下一轮
                webView.post {
                    if (isDestroyed) return@post
                    if (popup === child) closePopup()
                    webView.loadUrl(url)
                }
            }

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                forward(request.url)
                return true
            }

            override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
                // 部分导航（如表单提交）不经过 shouldOverrideUrlLoading
                if (url.isNullOrEmpty() || url.startsWith("about:")) return
                forward(Uri.parse(url))
            }
        }
        return child
    }

    private fun closePopup() {
        popup?.apply {
            stopLoading()
            destroy()
        }
        popup = null
    }

    /** 注入脚本交回内容的 JS 接口。 */
    private inner class Bridge {
        @JavascriptInterface
        fun submit(payload: String) {
            runOnUiThread { finishWith(payload) }
        }
    }

    private fun finishWith(value: String) {
        SchoolPayloadHolder.put(value)
        setResult(Activity.RESULT_OK)
        finish()
    }

    /** 把 strings.xml 里的按钮与面板文案以 JSON 对象填进注入脚本，JSONObject 负责转义。 */
    private fun injection(): String {
        val copy = JSONObject()
            .put("button", getString(R.string.school_import_button))
            .put("reading", getString(R.string.school_import_reading))
            .put("readFailed", getString(R.string.school_import_read_failed))
            .put("copyManually", getString(R.string.school_import_copy_manually))
            .put("submitted", getString(R.string.school_import_submitted))
            .put("fallbackTitle", getString(R.string.school_import_fallback_title))
            .put("close", getString(R.string.school_import_close))
        return INJECTION.replace(COPY_PLACEHOLDER, copy.toString())
    }

    override fun onDestroy() {
        closePopup()
        if (::webView.isInitialized) {
            webView.removeJavascriptInterface("DawnTickImport")
            webView.stopLoading()
            webView.destroy()
        }
        super.onDestroy()
    }

    companion object {
        /**
         * 注入到教务页面的脚本：右下角「导入到晓刻」按钮。
         * 采集规则与桌面端 apps/desktop/src-tauri/src/import-injection.js 的 collect() 保持一致
         * （documentElement.outerHTML、同源 iframe 递归到深度 2、去重、最大 1.5 MB）。
         * 内容通过 DawnTickImport.submit() 交回；接口不存在或内容过大时显示手动复制面板。
         * 界面文案由 injection() 替换 COPY_PLACEHOLDER 填入，其余部分原样作为 JavaScript 源码。
         */
        private const val COPY_PLACEHOLDER = "__DT_IMPORT_COPY__"

        private const val INJECTION: String = """(function () {
  if (window.__dtImportReady) {
    return;
  }
  window.__dtImportReady = true;

  var MAX_PAYLOAD = 1500000;
  var COPY = __DT_IMPORT_COPY__;

  var collect = function () {
    var parts = [];
    var seen = new Set();
    var walk = function (doc, depth) {
      if (!doc || depth > 2 || seen.has(doc)) {
        return;
      }
      seen.add(doc);
      try {
        parts.push(doc.documentElement.outerHTML);
      } catch (error) {}
      var frames = [];
      try {
        frames = Array.prototype.slice.call(doc.querySelectorAll('iframe,frame'));
      } catch (error) {}
      frames.forEach(function (frame) {
        try {
          walk(frame.contentDocument, depth + 1);
        } catch (error) {}
      });
    };
    walk(document, 0);
    var info = { v: 2, url: location.href, title: document.title, frames: parts.length };
    return '<<<DAWNTICK>>>' + JSON.stringify(info) + '<<<FRAME>>>' + parts.join('<<<FRAME>>>') + '<<<END>>>';
  };

  var showFallback = function (payload) {
    var previous = document.getElementById('dt-import-fallback');
    if (previous) {
      previous.remove();
    }
    var panel = document.createElement('div');
    panel.id = 'dt-import-fallback';
    panel.style.cssText =
      'position:fixed;right:18px;bottom:78px;z-index:2147483647;width:320px;max-width:80vw;padding:12px;border-radius:12px;background:#fff;color:#141414;box-shadow:0 6px 24px rgba(0,0,0,.35);font-size:13px;line-height:1.5';
    var title = document.createElement('div');
    title.textContent = COPY.fallbackTitle;
    var box = document.createElement('textarea');
    box.value = payload;
    box.style.cssText = 'width:100%;height:120px;margin-top:8px;font-size:11px';
    box.onclick = function () {
      box.select();
    };
    var close = document.createElement('button');
    close.type = 'button';
    close.textContent = COPY.close;
    close.style.cssText = 'margin-top:8px;padding:6px 12px;border:1px solid #ccc;border-radius:8px;background:#f5f5f5;cursor:pointer';
    close.onclick = function () {
      panel.remove();
    };
    panel.appendChild(title);
    panel.appendChild(box);
    panel.appendChild(close);
    document.body.appendChild(panel);
  };

  var mount = function () {
    if (!document.body || document.getElementById('dt-import-button')) {
      return;
    }
    var button = document.createElement('button');
    button.id = 'dt-import-button';
    button.type = 'button';
    button.textContent = COPY.button;
    button.style.cssText =
      'position:fixed;right:18px;bottom:18px;z-index:2147483647;padding:12px 20px;border:0;border-radius:999px;background:#ff6b4a;color:#141414;font-size:15px;font-weight:600;box-shadow:0 4px 14px rgba(0,0,0,.35);cursor:pointer';
    button.onclick = function () {
      button.textContent = COPY.reading;
      var payload;
      try {
        payload = collect();
      } catch (error) {
        button.textContent = COPY.readFailed;
        return;
      }
      var bridge = window.DawnTickImport;
      if (!bridge || typeof bridge.submit !== 'function' || payload.length > MAX_PAYLOAD) {
        showFallback(payload);
        button.textContent = COPY.copyManually;
        return;
      }
      try {
        bridge.submit(payload);
        button.textContent = COPY.submitted;
      } catch (error) {
        showFallback(payload);
        button.textContent = COPY.copyManually;
      }
    };
    document.body.appendChild(button);
  };

  // 教务菜单用 window.open 打开子页面，默认会被 WebView 拒绝且没有任何提示。
  // 改为在当前窗口内跳转：登录会话与「导入到晓刻」按钮都保留。
  try {
    var nativeOpen = window.open;
    window.open = function (targetUrl) {
      if (typeof targetUrl === 'string' && /^https?:\/\//i.test(targetUrl)) {
        window.location.href = targetUrl;
        return window;
      }
      if (typeof nativeOpen === 'function') {
        return nativeOpen.apply(window, arguments);
      }
      return null;
    };
  } catch (error) {}

  if (document.readyState === 'loading' && !document.body) {
    document.addEventListener('DOMContentLoaded', mount);
  } else {
    mount();
  }
})();"""
    }
}
