package fr.pokertraining.app;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.webkit.CookieManager;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.TextView;
import android.widget.Toast;

/**
 * Application Poker Training : un WebView plein écran qui charge le site (mêmes comptes que sur le web,
 * la session est conservée dans les cookies). Si le serveur est éteint, un écran natif l'indique et permet
 * de laisser un commentaire qui part vers la boîte e-mail du propriétaire.
 */
public class MainActivity extends Activity {

    private enum Panel { LOADING, SETUP, OFFLINE, WEB }

    private View root;
    private WebView web;
    private View loading;
    private View setup;
    private View offline;
    private EditText setupUrl;
    private TextView setupError;
    private EditText fbName;
    private EditText fbComment;
    private TextView fbHint;
    private TextView fbStatus;
    private Button fbSend;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private Panel current = Panel.LOADING;
    private boolean webConfigured = false;
    private int healthFailures = 0;
    private boolean checking = false;

    private final Runnable retryTask = () -> startFlow(true);
    private final Runnable healthTask = this::healthTick;

    // ------------------------------------------------------------------ cycle de vie
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);
        root = findViewById(R.id.root);
        web = findViewById(R.id.web);
        loading = findViewById(R.id.loading);
        setup = findViewById(R.id.setup);
        offline = findViewById(R.id.offline);
        setupUrl = findViewById(R.id.setupUrl);
        setupError = findViewById(R.id.setupError);
        fbName = findViewById(R.id.fbName);
        fbComment = findViewById(R.id.fbComment);
        fbHint = findViewById(R.id.fbHint);
        fbStatus = findViewById(R.id.fbStatus);
        fbSend = findViewById(R.id.fbSend);

        applyInsets();
        fbHint.setText(FeedbackSender.hasEndpoint() ? R.string.offline_hint_direct : R.string.offline_hint_mail);

        findViewById(R.id.setupSave).setOnClickListener(v -> saveServer());
        setupUrl.setOnEditorActionListener((v, id, e) -> {
            if (id == EditorInfo.IME_ACTION_DONE) { saveServer(); return true; }
            return false;
        });
        fbSend.setOnClickListener(v -> sendFeedback());
        findViewById(R.id.fbRetry).setOnClickListener(v -> startFlow(false));
        findViewById(R.id.fbChange).setOnClickListener(v -> {
            String u = serverUrl();
            setupUrl.setText(u == null ? "" : u);
            showPanel(Panel.SETUP);
        });

        startFlow(false);
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webConfigured) web.onResume();
        if (current == Panel.OFFLINE) scheduleRetry(1500);
        else if (current == Panel.WEB) scheduleHealth();
    }

    @Override
    protected void onPause() {
        handler.removeCallbacks(retryTask);
        handler.removeCallbacks(healthTask);
        if (webConfigured) { web.onPause(); CookieManager.getInstance().flush(); }
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        if (webConfigured) web.destroy();
        super.onDestroy();
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (current == Panel.WEB && web.canGoBack()) web.goBack();
        else if (current == Panel.SETUP && serverUrl() != null) startFlow(false);
        else super.onBackPressed();
    }

    // ------------------------------------------------------------------ affichage
    @SuppressWarnings("deprecation")
    private void applyInsets() {
        root.setOnApplyWindowInsetsListener((v, insets) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets i = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.ime());
                v.setPadding(i.left, i.top, i.right, i.bottom);
            } else {
                v.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                        insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            }
            return insets;
        });
        root.requestApplyInsets();
    }

    private void showPanel(Panel p) {
        current = p;
        web.setVisibility(p == Panel.WEB ? View.VISIBLE : View.GONE);
        loading.setVisibility(p == Panel.LOADING ? View.VISIBLE : View.GONE);
        setup.setVisibility(p == Panel.SETUP ? View.VISIBLE : View.GONE);
        offline.setVisibility(p == Panel.OFFLINE ? View.VISIBLE : View.GONE);
        // l'écran reste allumé pendant une partie
        if (p == Panel.WEB) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (p != Panel.OFFLINE) handler.removeCallbacks(retryTask);
        if (p != Panel.WEB) handler.removeCallbacks(healthTask);
        if (p != Panel.SETUP) hideKeyboard();
    }

    private void hideKeyboard() {
        InputMethodManager imm = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
        if (imm != null) imm.hideSoftInputFromWindow(root.getWindowToken(), 0);
    }

    // ------------------------------------------------------------------ serveur
    private String serverUrl() {
        String saved = getSharedPreferences("poker", MODE_PRIVATE).getString("serverUrl", null);
        String raw = (saved != null && !saved.trim().isEmpty()) ? saved : BuildConfig.DEFAULT_SERVER_URL;
        return raw.trim().isEmpty() ? null : ServerCheck.normalize(raw);
    }

    private void saveServer() {
        String url = ServerCheck.normalize(setupUrl.getText().toString());
        if (url == null) { setupError.setText(R.string.setup_invalid); return; }
        setupError.setText("");
        getSharedPreferences("poker", MODE_PRIVATE).edit().putString("serverUrl", url).apply();
        if (webConfigured) web.loadUrl("about:blank"); // nouvelle adresse : on repart d'une page propre
        startFlow(false);
    }

    /** Teste le serveur : s'il répond on ouvre le site, sinon on affiche l'écran « serveurs non lancés ». */
    private void startFlow(boolean auto) {
        final String base = serverUrl();
        if (base == null) { showPanel(Panel.SETUP); return; }
        if (checking) return;
        if (!auto) showPanel(Panel.LOADING);
        checking = true;
        new Thread(() -> {
            final boolean up = ServerCheck.isUp(base);
            runOnUiThread(() -> {
                checking = false;
                if (isFinishing() || isDestroyed()) return;
                if (up) {
                    if (current == Panel.OFFLINE) Toast.makeText(this, R.string.offline_server_back, Toast.LENGTH_SHORT).show();
                    openWeb(base);
                } else {
                    if (current != Panel.OFFLINE) showPanel(Panel.OFFLINE);
                    scheduleRetry(15000);
                }
            });
        }).start();
    }

    private void scheduleRetry(long delayMs) {
        handler.removeCallbacks(retryTask);
        handler.postDelayed(retryTask, delayMs);
    }

    // ------------------------------------------------------------------ WebView
    @SuppressWarnings("SetJavaScriptEnabled")
    private void configureWeb() {
        if (webConfigured) return;
        webConfigured = true;
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG);
        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        cm.setAcceptThirdPartyCookies(web, false);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setTextZoom(100);
        s.setUserAgentString(s.getUserAgentString() + " PokerTrainingApp/" + BuildConfig.VERSION_NAME);
        web.setBackgroundColor(getColor(R.color.bg));
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri target = request.getUrl();
                String b = serverUrl();
                Uri base = b == null ? null : Uri.parse(b);
                if (base != null && target.getHost() != null && target.getHost().equals(base.getHost())
                        && target.getPort() == base.getPort()) return false;
                if ("about".equals(target.getScheme())) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, target)); } catch (Exception ignored) { /* aucune appli */ }
                return true;
            }

            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) { healthFailures = 0; }

            @Override
            public void onPageFinished(WebView view, String url) { CookieManager.getInstance().flush(); }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) serverLost();
            }

            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse resp) {
                if (request.isForMainFrame() && resp.getStatusCode() >= 500) serverLost();
            }
        });
    }

    private void openWeb(String base) {
        configureWeb();
        String url = web.getUrl();
        boolean needLoad = url == null || url.isEmpty() || url.equals("about:blank") || !url.startsWith(base) || current == Panel.OFFLINE;
        showPanel(Panel.WEB);
        if (needLoad) web.loadUrl(base);
        healthFailures = 0;
        scheduleHealth();
    }

    /** La page principale n'a pas pu être chargée : écran « serveurs non lancés ». */
    private void serverLost() {
        if (current == Panel.OFFLINE) return;
        if (webConfigured) web.stopLoading();
        showPanel(Panel.OFFLINE);
        scheduleRetry(15000);
    }

    /** Pendant une partie : si le serveur disparaît (2 échecs de suite), on affiche l'écran dédié. */
    private void scheduleHealth() {
        handler.removeCallbacks(healthTask);
        handler.postDelayed(healthTask, 20000);
    }

    private void healthTick() {
        final String base = serverUrl();
        if (base == null || current != Panel.WEB) return;
        new Thread(() -> {
            final boolean up = ServerCheck.isUp(base);
            runOnUiThread(() -> {
                if (isFinishing() || isDestroyed() || current != Panel.WEB) return;
                healthFailures = up ? 0 : healthFailures + 1;
                if (healthFailures >= 2) serverLost(); else scheduleHealth();
            });
        }).start();
    }

    // ------------------------------------------------------------------ commentaire « je veux jouer »
    private void sendFeedback() {
        final String comment = fbComment.getText().toString().trim();
        final String who = fbName.getText().toString().trim();
        fbStatus.setTextColor(getColor(R.color.danger));
        if (comment.isEmpty()) { fbStatus.setText(R.string.offline_empty_comment); return; }
        final String subject = getString(R.string.mail_subject);
        final String body = FeedbackSender.buildBody(getString(R.string.mail_body_intro), who, comment, serverUrl());

        if (FeedbackSender.hasEndpoint()) {
            fbSend.setEnabled(false);
            fbStatus.setTextColor(getColor(R.color.muted));
            fbStatus.setText(R.string.offline_sending);
            new Thread(() -> {
                final boolean ok = FeedbackSender.postToEndpoint(subject, body, who);
                runOnUiThread(() -> {
                    if (isFinishing() || isDestroyed()) return;
                    fbSend.setEnabled(true);
                    if (ok) {
                        fbStatus.setTextColor(getColor(R.color.ok));
                        fbStatus.setText(R.string.offline_sent);
                        fbComment.setText("");
                    } else {
                        openMail(subject, body); // l'envoi automatique a échoué : on retombe sur l'application e-mail
                    }
                });
            }).start();
        } else {
            openMail(subject, body);
        }
    }

    private void openMail(String subject, String body) {
        Intent intent = FeedbackSender.mailIntent(subject, body);
        if (getPackageManager().resolveActivity(intent, 0) != null) {
            try {
                startActivity(intent);
                fbStatus.setTextColor(getColor(R.color.ok));
                fbStatus.setText(R.string.offline_sent_mail);
                return;
            } catch (Exception ignored) { /* on retombe sur le presse-papiers */ }
        }
        ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
        if (cm != null) cm.setPrimaryClip(ClipData.newPlainText(subject, body));
        fbStatus.setTextColor(getColor(R.color.danger));
        fbStatus.setText(getString(R.string.offline_no_mail_app, FeedbackSender.email()));
    }
}
