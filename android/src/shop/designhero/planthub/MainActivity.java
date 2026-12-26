package shop.designhero.planthub;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.provider.MediaStore;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

/** Shows the Plant Hub page and gives it what a browser does not: live Bluetooth signals, sensors by number, and speech. */
public class MainActivity extends Activity {
  static final String HOST = "planthub.designhero.shop"; // everyone, with a Google sign-in
  static final String HOUSE = "plants.designhero.shop"; // the household, with Home Assistant. Opened from inside the page
  static final String START = "https://" + HOST + "/";
  static final int PHOTO = 1;
  WebView web;
  Bridge bridge;
  volatile boolean trusted; // the page on screen is Plant Hub itself, not a login page or anything else
  ValueCallback<Uri[]> photoCb;
  boolean camera;
  boolean failed; // the "No internet" page is on screen

  @Override protected void onCreate(Bundle b) {
    super.onCreate(b);
    web = new WebView(this);
    web.setBackgroundColor(0xFF121A13);
    FrameLayout box = new FrameLayout(this);
    box.setBackgroundColor(0xFF121A13);
    box.addView(web);
    // Android 15 and later draws apps under the status bar and the keyboard: keep the page clear of both
    box.setOnApplyWindowInsetsListener(new View.OnApplyWindowInsetsListener() {
      @Override public WindowInsets onApplyWindowInsets(View v, WindowInsets i) {
        v.setPadding(i.getSystemWindowInsetLeft(), i.getSystemWindowInsetTop(), i.getSystemWindowInsetRight(), i.getSystemWindowInsetBottom());
        return i.consumeSystemWindowInsets();
      }
    });
    setContentView(box);
    WebSettings s = web.getSettings();
    s.setJavaScriptEnabled(true);
    s.setDomStorageEnabled(true);
    s.setMediaPlaybackRequiresUserGesture(false);
    s.setAllowFileAccess(false);
    s.setAllowContentAccess(true);
    s.setTextZoom(100);
    bridge = new Bridge(this);
    web.addJavascriptInterface(new Object() {
      @JavascriptInterface public int version() { return 2; } // 2: reminders and sign-in through the browser. 3 will be: buying a plan
      @JavascriptInterface public void call(final String id, final String cmd, final String args) {
        if (!trusted) return;
        runOnUiThread(new Runnable() { public void run() { if (trusted) bridge.call(id, cmd, args); } });
      }
    }, "PlantHubApp");
    web.setWebViewClient(new WebViewClient() {
      @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
        if (!r.isForMainFrame()) return false;
        failed = false;
        Uri u = r.getUrl();
        if (inside(u)) return false;
        if ("https".equals(u.getScheme()) || "http".equals(u.getScheme())) {
          try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (ActivityNotFoundException e) { }
        }
        return true;
      }
      @Override public void onPageStarted(WebView v, String url, android.graphics.Bitmap i) {
        trusted = false;
        bridge.stopAll();
      }
      @Override public void onPageCommitVisible(WebView v, String url) {
        Uri u = Uri.parse(url);
        trusted = !failed && "https".equals(u.getScheme()) && (HOST.equals(u.getHost()) || HOUSE.equals(u.getHost()));
      }
      @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
        if (!r.isForMainFrame()) return;
        failed = true;
        v.loadDataWithBaseURL(null, "<meta name=viewport content='width=device-width'><body style='background:#121A13;color:#fff;font:20px sans-serif;text-align:center;padding:30vh 24px 0'><b>No internet</b><p>Plant Hub needs a connection.</p><a href='" + START + "' style='display:block;background:#93D67B;color:#121A13;padding:18px;border-radius:16px;text-decoration:none;font-weight:700'>Try again</a>", "text/html", "utf-8", START);
      }
      @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) { recreate(); return true; }
    });
    web.setWebChromeClient(new WebChromeClient() {
      @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
        if (photoCb != null) photoCb.onReceiveValue(null);
        photoCb = cb;
        camera = p.isCaptureEnabled();
        Intent i;
        if (camera) {
          PhotoProvider.file(MainActivity.this).delete();
          i = new Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT, PhotoProvider.URI);
          i.setClipData(android.content.ClipData.newRawUri("", PhotoProvider.URI));
          i.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
        } else i = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("image/*");
        try { startActivityForResult(i, PHOTO); } catch (ActivityNotFoundException e) { photoCb = null; cb.onReceiveValue(null); }
        return true;
      }
    });
    String back = signedIn(getIntent());
    web.loadUrl(b == null && back != null ? back : START);
  }

  // Google only signs people in inside a real browser. That browser comes back here with a one-time code, planthub://signin?s=...
  static String signedIn(Intent i) {
    Uri u = i == null ? null : i.getData();
    if (u == null || !"planthub".equals(u.getScheme()) || !"signin".equals(u.getHost())) return null;
    String s = u.getQueryParameter("s");
    return s != null && s.matches("[A-Za-z0-9_.-]{1,2100}") ? START + "?s=" + s : null;
  }
  @Override protected void onNewIntent(Intent i) {
    super.onNewIntent(i);
    String back = signedIn(i);
    if (back != null) { failed = false; web.loadUrl(back); }
  }

  static boolean inside(Uri u) {
    String h = u.getHost();
    return "https".equals(u.getScheme()) && h != null && (h.equals(HOST) || h.equals(HOUSE) || h.endsWith(".cloudflareaccess.com") || h.equals("dash.cloudflare.com"));
  }

  @Override protected void onActivityResult(int req, int res, Intent data) {
    if (req != PHOTO || photoCb == null) return;
    Uri u = res != RESULT_OK ? null : camera ? (PhotoProvider.file(this).length() > 0 ? PhotoProvider.URI : null) : data == null ? null : data.getData();
    photoCb.onReceiveValue(u == null ? null : new Uri[]{u});
    photoCb = null;
  }

  @Override public void onRequestPermissionsResult(int req, String[] p, int[] r) { bridge.permission(req, r); }

  void awake(boolean on) {
    if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
  }

  @Override public void onBackPressed() {
    if (!trusted) { if (web.canGoBack()) web.goBack(); else moveTaskToBack(true); return; }
    web.evaluateJavascript("window.phBack?phBack():false", new ValueCallback<String>() {
      public void onReceiveValue(String v) { if (!"true".equals(v)) moveTaskToBack(true); }
    });
  }

  @Override protected void onPause() { super.onPause(); CookieManager.getInstance().flush(); }
  @Override protected void onStop() { super.onStop(); bridge.stopAll(); }
  @Override protected void onDestroy() { bridge.close(); web.destroy(); super.onDestroy(); }
}
