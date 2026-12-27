package io.github.shieldstrike.app.ui;

import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.TextView;

import androidx.activity.OnBackPressedCallback;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.appcompat.app.AppCompatActivity;

import java.util.Locale;

import io.github.shieldstrike.app.MainActivity;
import io.github.shieldstrike.app.R;
import io.github.shieldstrike.app.core.BlockerStorage;

/**
 * Fast, confidential full-screen native overlay styled with the Midnight Sanctuary palette.
 *
 * <p>Launched directly from {@link io.github.shieldstrike.app.service.BlockerAccessibilityService}
 * when restricted content or a locked Settings tamper attempt is detected. Keeps copy calm,
 * discreet, and locale-matched (Persian RTL / English LTR) with zero explicit or guilt language.
 */
public class BlockOverlayActivity extends AppCompatActivity {

    public static final String EXTRA_REASON = "io.github.shieldstrike.app.EXTRA_REASON";
    public static final String EXTRA_PENDING_ACTION = "io.github.shieldstrike.app.EXTRA_PENDING_ACTION";

    public static final String REASON_CONTENT_BLOCKED = "CONTENT_BLOCKED";
    public static final String REASON_ANTI_TAMPER = "ANTI_TAMPER";
    public static final String REASON_MINDFUL_PAUSE = "MINDFUL_PAUSE";

    private TextView badgeView;
    private TextView titleView;
    private TextView bodyView;

    @NonNull
    public static Intent createIntent(@NonNull Context context, @NonNull String reason) {
        Intent intent = new Intent(context, BlockOverlayActivity.class);
        intent.putExtra(EXTRA_REASON, reason);
        intent.addFlags(
                Intent.FLAG_ACTIVITY_NEW_TASK
                        | Intent.FLAG_ACTIVITY_CLEAR_TOP
                        | Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS
        );
        return intent;
    }

    @Override
    protected void onCreate(@Nullable Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        setContentView(R.layout.activity_block_overlay);

        View rootView = findViewById(R.id.overlay_root);
        badgeView = findViewById(R.id.overlay_badge);
        titleView = findViewById(R.id.overlay_title);
        bodyView = findViewById(R.id.overlay_body);
        Button panicButton = findViewById(R.id.btn_open_panic);
        Button homeButton = findViewById(R.id.btn_return_home);

        boolean isPersian = isPersianLocale();
        rootView.setLayoutDirection(isPersian ? View.LAYOUT_DIRECTION_RTL : View.LAYOUT_DIRECTION_LTR);

        bindReason(getIntent());

        panicButton.setOnClickListener(v -> openPanicProtocol());
        homeButton.setOnClickListener(v -> returnHome());

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                returnHome();
            }
        });
    }

    @Override
    protected void onNewIntent(@NonNull Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        bindReason(intent);
    }

    private void bindReason(@Nullable Intent intent) {
        String reason = intent != null ? intent.getStringExtra(EXTRA_REASON) : REASON_CONTENT_BLOCKED;
        if (REASON_ANTI_TAMPER.equals(reason)) {
            badgeView.setText(R.string.overlay_badge_anti_tamper);
            titleView.setText(R.string.overlay_title_anti_tamper);
            bodyView.setText(R.string.overlay_body_anti_tamper);
        } else if (REASON_MINDFUL_PAUSE.equals(reason)) {
            badgeView.setText(R.string.overlay_badge_mindful_pause);
            titleView.setText(R.string.overlay_title_mindful_pause);
            bodyView.setText(R.string.overlay_body_mindful_pause);
        } else {
            badgeView.setText(R.string.overlay_badge_content_blocked);
            titleView.setText(R.string.overlay_title_content_blocked);
            bodyView.setText(R.string.overlay_body_content_blocked);
        }
    }

    private void openPanicProtocol() {
        BlockerStorage.getInstance(this).setPendingAction(BlockerStorage.PENDING_ACTION_PANIC);

        Intent mainIntent = new Intent(this, MainActivity.class);
        mainIntent.putExtra(EXTRA_PENDING_ACTION, BlockerStorage.PENDING_ACTION_PANIC);
        mainIntent.addFlags(
                Intent.FLAG_ACTIVITY_NEW_TASK
                        | Intent.FLAG_ACTIVITY_CLEAR_TOP
                        | Intent.FLAG_ACTIVITY_SINGLE_TOP
        );
        startActivity(mainIntent);
        finish();
    }

    private void returnHome() {
        Intent homeIntent = new Intent(Intent.ACTION_MAIN);
        homeIntent.addCategory(Intent.CATEGORY_HOME);
        homeIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        startActivity(homeIntent);
        finish();
    }

    private boolean isPersianLocale() {
        Locale locale = getResources().getConfiguration().getLocales().get(0);
        if (locale == null) {
            locale = Locale.getDefault();
        }
        return locale != null && "fa".equalsIgnoreCase(locale.getLanguage());
    }
}
