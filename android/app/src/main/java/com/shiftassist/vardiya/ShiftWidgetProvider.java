package com.shiftassist.vardiya;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.view.View;
import android.widget.RemoteViews;
import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONException;
import org.json.JSONObject;

public class ShiftWidgetProvider extends AppWidgetProvider {

    private static final ExecutorService WIDGET_EXECUTOR = Executors.newSingleThreadExecutor();

    public static final String PREFS_NAME = "shift_assist_widget_prefs";
    public static final String KEY_SNAPSHOT = "shift_snapshot_json";

    private static final int DEFAULT_SHIFT_COLOR = Color.parseColor("#3B82F6");
    private static final int EMPTY_PILL_COLOR = Color.parseColor("#334155");
    private static final int DARK_TEXT_COLOR = Color.parseColor("#0F172A");
    private static final int LIGHT_TEXT_COLOR = Color.parseColor("#FFFFFF");

    // Indexed by Calendar.DAY_OF_WEEK - 1 (Sunday = 0)
    private static final String[] TR_DAY_ABBR = {
        "Paz", "Pzt", "Sal", "Çar", "Per", "Cum", "Cmt"
    };

    private static final int[] DOW_IDS = {
        R.id.day_0_dow, R.id.day_1_dow, R.id.day_2_dow, R.id.day_3_dow, R.id.day_4_dow
    };
    private static final int[] NUM_IDS = {
        R.id.day_0_num, R.id.day_1_num, R.id.day_2_num, R.id.day_3_num, R.id.day_4_num
    };
    private static final int[] PILL_BG_IDS = {
        R.id.day_0_pill_bg, R.id.day_1_pill_bg, R.id.day_2_pill_bg, R.id.day_3_pill_bg, R.id.day_4_pill_bg
    };
    private static final int[] SHORT_IDS = {
        R.id.day_0_short, R.id.day_1_short, R.id.day_2_short, R.id.day_3_short, R.id.day_4_short
    };
    private static final int[] TIME_IDS = {
        R.id.day_0_time, R.id.day_1_time, R.id.day_2_time, R.id.day_3_time, R.id.day_4_time
    };

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        if (appWidgetIds == null || appWidgetIds.length == 0) {
            return;
        }
        dispatchWidgetUpdate(context, appWidgetIds, goAsync());
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || intent.getAction() == null) {
            super.onReceive(context, intent);
            return;
        }
        String action = intent.getAction();
        if (AppWidgetManager.ACTION_APPWIDGET_UPDATE.equals(action)) {
            int[] appWidgetIds = intent.getIntArrayExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS);
            if (appWidgetIds != null && appWidgetIds.length > 0) {
                dispatchWidgetUpdate(context, appWidgetIds, goAsync());
            }
            return;
        }
        if (Intent.ACTION_DATE_CHANGED.equals(action)
                || Intent.ACTION_TIME_CHANGED.equals(action)
                || Intent.ACTION_TIMEZONE_CHANGED.equals(action)) {
            dispatchWidgetUpdate(context, null, goAsync());
            return;
        }
        super.onReceive(context, intent);
    }

    public static void updateAllWidgets(Context context) {
        dispatchWidgetUpdate(context, null, null);
    }

    private static void dispatchWidgetUpdate(
            Context context,
            int[] appWidgetIds,
            PendingResult pendingResult
    ) {
        Context appContext = context.getApplicationContext();
        Context safeContext = appContext != null ? appContext : context;
        int[] idsCopy = appWidgetIds != null ? appWidgetIds.clone() : null;
        try {
            WIDGET_EXECUTOR.execute(() -> {
                try {
                    updateWidgets(safeContext, idsCopy);
                } finally {
                    if (pendingResult != null) {
                        pendingResult.finish();
                    }
                }
            });
        } catch (RuntimeException e) {
            if (pendingResult != null) {
                pendingResult.finish();
            }
        }
    }

    private static void updateWidgets(Context context, int[] requestedIds) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        int[] ids = requestedIds;
        if (ids == null) {
            ComponentName component = new ComponentName(context, ShiftWidgetProvider.class);
            ids = manager.getAppWidgetIds(component);
        }
        if (ids == null || ids.length == 0) {
            return;
        }

        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String rawJson = prefs.getString(KEY_SNAPSHOT, null);

        JSONObject root = parseJsonObject(rawJson);
        JSONObject days = root != null ? root.optJSONObject("days") : null;
        String teamName = root != null ? root.optString("teamName", "").trim() : "";

        Intent launchIntent = new Intent(context, MainActivity.class);
        launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pendingIntent = PendingIntent.getActivity(
            context,
            0,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        RemoteViews views = buildRemoteViews(context, pendingIntent, teamName, days);
        manager.updateAppWidget(ids, views);
    }

    private static RemoteViews buildRemoteViews(
            Context context,
            PendingIntent pendingIntent,
            String teamName,
            JSONObject days
    ) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_shift_5day);
        views.setOnClickPendingIntent(R.id.widget_root, pendingIntent);
        views.setTextViewText(R.id.widget_team_name, teamName);

        if (days == null) {
            showEmptyState(views);
            return views;
        }

        SimpleDateFormat isoFormat = new SimpleDateFormat("yyyy-MM-dd", Locale.US);
        Calendar cal = Calendar.getInstance();
        int matchedCount = 0;

        for (int i = 0; i < 5; i++) {
            String dateKey = isoFormat.format(cal.getTime());
            int dowIndex = Math.max(0, Math.min(6, cal.get(Calendar.DAY_OF_WEEK) - 1));
            int dayOfMonth = cal.get(Calendar.DAY_OF_MONTH);

            views.setTextViewText(DOW_IDS[i], TR_DAY_ABBR[dowIndex]);
            views.setTextViewText(NUM_IDS[i], String.valueOf(dayOfMonth));

            JSONObject entry = days.optJSONObject(dateKey);
            if (entry != null) {
                matchedCount++;
                String shortName = resolveShortLabel(entry);
                String startTime = resolveStartTime(entry);
                int pillColor = parseColorSafe(entry.optString("color", ""), DEFAULT_SHIFT_COLOR);

                views.setTextViewText(SHORT_IDS[i], shortName);
                views.setTextColor(SHORT_IDS[i], pickContrastTextColor(pillColor));
                views.setInt(PILL_BG_IDS[i], "setColorFilter", pillColor);
                views.setTextViewText(TIME_IDS[i], startTime.isEmpty() ? "—" : startTime);
            } else {
                views.setTextViewText(SHORT_IDS[i], "—");
                views.setTextColor(SHORT_IDS[i], LIGHT_TEXT_COLOR);
                views.setInt(PILL_BG_IDS[i], "setColorFilter", EMPTY_PILL_COLOR);
                views.setTextViewText(TIME_IDS[i], "—");
            }

            cal.add(Calendar.DAY_OF_MONTH, 1);
        }

        if (matchedCount == 0) {
            showEmptyState(views);
        } else {
            views.setViewVisibility(R.id.widget_empty_text, View.GONE);
            views.setViewVisibility(R.id.widget_days_row, View.VISIBLE);
        }

        return views;
    }

    private static void showEmptyState(RemoteViews views) {
        views.setViewVisibility(R.id.widget_days_row, View.GONE);
        views.setViewVisibility(R.id.widget_empty_text, View.VISIBLE);
    }

    private static JSONObject parseJsonObject(String raw) {
        if (raw == null || raw.trim().isEmpty()) {
            return null;
        }
        try {
            return new JSONObject(raw);
        } catch (JSONException ignored) {
            return null;
        }
    }

    private static String resolveStartTime(JSONObject entry) {
        String startTime = entry.optString("startTime", "").trim();
        if (!startTime.isEmpty()) {
            return startTime;
        }
        String range = entry.optString("time", "").trim();
        if (range.isEmpty()) {
            return "";
        }
        int dashIdx = range.indexOf('-');
        return dashIdx > 0 ? range.substring(0, dashIdx).trim() : range;
    }

    private static String resolveShortLabel(JSONObject entry) {
        String shortVal = entry.optString("short", "").trim();
        if (!shortVal.isEmpty()) {
            return shortVal;
        }
        String label = entry.optString("label", "").trim();
        if (label.isEmpty()) {
            label = entry.optString("name", "").trim();
        }
        if (label.isEmpty()) {
            return "—";
        }
        return label.length() > 6 ? label.substring(0, 6) : label;
    }

    private static int parseColorSafe(String hex, int fallback) {
        if (hex == null || hex.trim().isEmpty()) {
            return fallback;
        }
        try {
            return Color.parseColor(hex.trim());
        } catch (IllegalArgumentException ignored) {
            return fallback;
        }
    }

    private static int pickContrastTextColor(int backgroundColor) {
        double luminance = (0.299 * Color.red(backgroundColor)
                + 0.587 * Color.green(backgroundColor)
                + 0.114 * Color.blue(backgroundColor)) / 255.0;
        return luminance > 0.6 ? DARK_TEXT_COLOR : LIGHT_TEXT_COLOR;
    }
}
