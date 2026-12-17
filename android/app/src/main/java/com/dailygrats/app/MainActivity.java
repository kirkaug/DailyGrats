package com.dailygrats.app;

import android.content.res.Configuration;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.Window;
import android.webkit.WebView;
import androidx.annotation.NonNull;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsAnimationCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;
import java.util.List;
import java.util.Locale;

public class MainActivity extends BridgeActivity {

    private int lastTopPx = 0;
    private int lastRightPx = 0;
    private int lastBottomPx = 0;
    private int lastLeftPx = 0;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        applyWindowBackgroundAndBarStyle(getResources().getConfiguration());
        setupEdgeToEdgeInsets();
    }

    @Override
    public void onResume() {
        super.onResume();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM) {
            View decorView = getWindow().getDecorView();
            decorView.post(() -> ViewCompat.requestApplyInsets(decorView));
        }
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        applyWindowBackgroundAndBarStyle(newConfig);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM) {
            View decorView = getWindow().getDecorView();
            decorView.post(() -> ViewCompat.requestApplyInsets(decorView));
        }
    }

    private void applyWindowBackgroundAndBarStyle(Configuration config) {
        Window window = getWindow();
        View decorView = window.getDecorView();

        boolean isNight = (config.uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        int bgColor = isNight ? 0xFF1A1C2E : 0xFF667EEA;
        decorView.setBackgroundColor(bgColor);
        if (bridge != null && bridge.getWebView() != null) {
            bridge.getWebView().setBackgroundColor(bgColor);
        }

        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, decorView);
        controller.setAppearanceLightStatusBars(false);
        controller.setAppearanceLightNavigationBars(false);
    }

    private void setupEdgeToEdgeInsets() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.VANILLA_ICE_CREAM) {
            return;
        }

        View decorView = getWindow().getDecorView();

        ViewCompat.setOnApplyWindowInsetsListener(decorView, (v, insets) -> {
            Insets systemBars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
            );
            Insets ime = insets.getInsets(WindowInsetsCompat.Type.ime());
            boolean imeVisible = insets.isVisible(WindowInsetsCompat.Type.ime()) && ime.bottom > 0;

            // Resize the root content area cleanly above the IME on Android 15+.
            v.setPadding(0, 0, 0, imeVisible ? ime.bottom : 0);

            // When a docked IME covers the navigation bar, clear bottom safe-area inset
            // so the layout does not add extra spacing above the keyboard.
            int bottomSafeInset = imeVisible
                ? Math.max(0, systemBars.bottom - ime.bottom)
                : systemBars.bottom;

            Insets adjustedSystemBars = Insets.of(
                systemBars.left,
                systemBars.top,
                systemBars.right,
                bottomSafeInset
            );

            injectSafeAreaCss(adjustedSystemBars);

            // Do not return WindowInsetsCompat.CONSUMED (breaks Chromium inset recalculation,
            // crbug.com/461332423). Pass adjusted system bar insets for WebView >= 140 while
            // explicitly zeroing IME insets because DecorView padding already resized the WebView
            // above the keyboard — preventing WebView >= 139 from double-shrinking its
            // VisualViewport and panning the header off-screen.
            return new WindowInsetsCompat.Builder(insets)
                .setInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout(),
                    adjustedSystemBars
                )
                .setInsets(WindowInsetsCompat.Type.ime(), Insets.NONE)
                .setVisible(WindowInsetsCompat.Type.ime(), false)
                .build();
        });

        // Drive frame-by-frame IME resize on DecorView and prevent raw IME animation frames
        // from leaking down into WebView >= 139.
        ViewCompat.setWindowInsetsAnimationCallback(
            decorView,
            new WindowInsetsAnimationCompat.Callback(WindowInsetsAnimationCompat.Callback.DISPATCH_MODE_STOP) {
                @NonNull
                @Override
                public WindowInsetsCompat onProgress(
                    @NonNull WindowInsetsCompat insets,
                    @NonNull List<WindowInsetsAnimationCompat> runningAnimations
                ) {
                    boolean hasImeAnimation = false;
                    for (WindowInsetsAnimationCompat anim : runningAnimations) {
                        if ((anim.getTypeMask() & WindowInsetsCompat.Type.ime()) != 0) {
                            hasImeAnimation = true;
                            break;
                        }
                    }
                    if (hasImeAnimation) {
                        Insets ime = insets.getInsets(WindowInsetsCompat.Type.ime());
                        decorView.setPadding(0, 0, 0, ime.bottom);
                    }
                    return new WindowInsetsCompat.Builder(insets)
                        .setInsets(WindowInsetsCompat.Type.ime(), Insets.NONE)
                        .setVisible(WindowInsetsCompat.Type.ime(), false)
                        .build();
                }

                @Override
                public void onEnd(@NonNull WindowInsetsAnimationCompat animation) {
                    if ((animation.getTypeMask() & WindowInsetsCompat.Type.ime()) != 0) {
                        ViewCompat.requestApplyInsets(decorView);
                    }
                }
            }
        );

        if (bridge != null) {
            bridge.addWebViewListener(
                new WebViewListener() {
                    @Override
                    public void onPageCommitVisible(WebView view, String url) {
                        super.onPageCommitVisible(view, url);
                        applyCachedSafeAreaCss();
                        ViewCompat.requestApplyInsets(decorView);
                    }

                    @Override
                    public void onPageLoaded(WebView webView) {
                        super.onPageLoaded(webView);
                        applyCachedSafeAreaCss();
                        ViewCompat.requestApplyInsets(decorView);
                    }
                }
            );
        }

        decorView.post(() -> ViewCompat.requestApplyInsets(decorView));
    }

    private void injectSafeAreaCss(Insets insets) {
        float density = getResources().getDisplayMetrics().density;
        lastTopPx = toCssPixels(insets.top, density);
        lastRightPx = toCssPixels(insets.right, density);
        lastBottomPx = toCssPixels(insets.bottom, density);
        lastLeftPx = toCssPixels(insets.left, density);
        applyCachedSafeAreaCss();
    }

    private void applyCachedSafeAreaCss() {
        if (bridge == null || bridge.getWebView() == null) {
            return;
        }
        String script = String.format(
            Locale.US,
            "try {" +
                "document.documentElement.style.setProperty('--safe-area-inset-top','%dpx');" +
                "document.documentElement.style.setProperty('--safe-area-inset-right','%dpx');" +
                "document.documentElement.style.setProperty('--safe-area-inset-bottom','%dpx');" +
                "document.documentElement.style.setProperty('--safe-area-inset-left','%dpx');" +
                "} catch(e) {}",
            lastTopPx,
            lastRightPx,
            lastBottomPx,
            lastLeftPx
        );
        bridge.executeOnMainThread(() -> {
            if (bridge != null && bridge.getWebView() != null) {
                bridge.getWebView().evaluateJavascript(script, null);
            }
        });
    }

    private static int toCssPixels(int physicalPx, float density) {
        if (physicalPx <= 0 || density <= 0f) {
            return 0;
        }
        return (int) Math.ceil(physicalPx / density);
    }
}
