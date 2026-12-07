package app.vadedefteri;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.service.notification.StatusBarNotification;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.time.Instant;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

public final class ReminderReceiver extends BroadcastReceiver {
    static final String CHANNEL = "vade_reminders";
    private static final String ALARM = "app.vadedefteri.REMINDER_ALARM";
    private static final String HOUR = "app.vadedefteri.REMINDER_HOUR";
    private static final String TOMORROW = "app.vadedefteri.REMINDER_TOMORROW";
    private static final DateTimeFormatter DATE_TEXT = DateTimeFormatter.ofPattern("d MMMM", Locale.forLanguageTag("tr-TR"));
    private static final LocalDate END = LocalDate.of(2100, 12, 31);

    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent.getAction();
        Instant now = Instant.now();
        if (HOUR.equals(action) || TOMORROW.equals(action)) {
            postpone(context, intent.getStringExtra("id"), intent.getStringExtra("date"),
                HOUR.equals(action) ? "hour" : "tomorrow", now);
        } else {
            refresh(context, now, ALARM.equals(action));
        }
    }

    static boolean enabled(Context context) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel(CHANNEL, "Ödeme hatırlatmaları",
            NotificationManager.IMPORTANCE_DEFAULT));
        return manager.areNotificationsEnabled() &&
            manager.getNotificationChannel(CHANNEL).getImportance() != NotificationManager.IMPORTANCE_NONE;
    }

    private static SharedPreferences preferences(Context context) {
        return context.getSharedPreferences("reminders", Context.MODE_PRIVATE);
    }

    static synchronized String postponed(Context context) {
        return preferences(context).getString("postponed", "{}");
    }

    static synchronized void update(Context context, String payload) {
        if (payload == null || payload.length() > 16_000_000) return;
        try {
            JSONObject incoming = new JSONObject(payload);
            Map<String, Rule> oldRules = rules(preferences(context).getString("schedule", "{}"));
            JSONArray definitions = incoming.getJSONArray("rules");
            JSONArray paid = incoming.getJSONArray("paid");
            if (definitions.length() > 1000 || paid.length() > 100_000) return;
            Instant now = Instant.now();
            LocalDate today = localDate(now);
            for (int i = 0; i < definitions.length(); i++) {
                JSONObject details = definitions.getJSONObject(i);
                Rule rule = Rule.from(details, today);
                Rule old = oldRules.get(rule.id);
                LocalDate first = old != null && old.start.equals(rule.start) && old.period.equals(rule.period)
                    && old.kind.equals(rule.kind) ? old.first : today;
                details.put("first", first.toString());
            }
            preferences(context).edit().putString("schedule", incoming.toString()).commit();
            refresh(context, now, false);
        } catch (JSONException | IllegalArgumentException ignored) {
            // Retain the previous schedule when the incoming data is invalid.
        }
    }

    static synchronized long postpone(Context context, String id, String due, String choice, Instant now) {
        if (id == null || due == null || choice == null || !enabled(context)) return 0;
        try {
            SharedPreferences prefs = preferences(context);
            String snapshot = prefs.getString("schedule", "{}");
            Rule rule = rules(snapshot).get(id);
            LocalDate date = date(due);
            String key = id + '@' + due;
            if (rule == null || !date.equals(rule.nextOnOrAfter(date)) || date.isAfter(localDate(now)) ||
                paid(snapshot).contains(key)) return 0;
            long time = switch (choice) {
                case "hour" -> now.plus(1, ChronoUnit.HOURS).toEpochMilli();
                case "tomorrow" -> atNine(localDate(now).plusDays(1));
                default -> 0;
            };
            if (time == 0) return 0;
            JSONObject postponed = new JSONObject(prefs.getString("postponed", "{}"));
            postponed.put(key, time);
            prefs.edit().putString("postponed", postponed.toString()).commit();
            context.getSystemService(NotificationManager.class).cancel(key, 1);
            refresh(context, now, false);
            return time;
        } catch (JSONException | IllegalArgumentException ignored) {
            return 0;
        }
    }

    static synchronized void refresh(Context context, Instant now, boolean deliver) {
        SharedPreferences prefs = preferences(context);
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        PendingIntent alarm = PendingIntent.getBroadcast(context, 0,
            new Intent(context, ReminderReceiver.class).setAction(ALARM), PendingIntent.FLAG_IMMUTABLE);
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        try {
            String snapshot = prefs.getString("schedule", "{}");
            Map<String, Rule> rules = rules(snapshot);
            Set<String> paid = paid(snapshot);
            JSONObject postponed = new JSONObject(prefs.getString("postponed", "{}"));
            Set<String> delivered = keys(new JSONArray(prefs.getString("delivered", "[]")));
            LocalDate oldest = localDate(now).minusDays(1);
            delivered.removeIf(key -> key.substring(key.lastIndexOf('@') + 1).compareTo(oldest.toString()) < 0);

            for (StatusBarNotification notification : manager.getActiveNotifications()) {
                String key = notification.getTag();
                if (key != null && (paid.contains(key) || ruleFor(rules, key) == null || postponed.has(key))) {
                    manager.cancel(key, 1);
                }
            }

            boolean allowed = enabled(context);
            long next = Long.MAX_VALUE;
            var marks = new ArrayList<String>();
            postponed.keys().forEachRemaining(marks::add);
            for (String key : marks) {
                Rule rule = ruleFor(rules, key);
                if (rule == null || paid.contains(key)) {
                    postponed.remove(key);
                    continue;
                }
                long time = postponed.getLong(key);
                if (!allowed) continue;
                if (deliver && time <= now.toEpochMilli()) {
                    post(context, rule, key, dueIn(key));
                    delivered.add(key);
                    postponed.remove(key);
                } else {
                    next = Math.min(next, time);
                }
            }

            if (allowed) {
                for (Rule rule : rules.values()) {
                    LocalDate from = oldest.isAfter(rule.first) ? oldest : rule.first;
                    for (LocalDate due = rule.nextOnOrAfter(from); due != null; due = rule.nextOnOrAfter(due.plusDays(1))) {
                        String key = rule.id + '@' + due;
                        if (paid.contains(key) || delivered.contains(key) || postponed.has(key)) continue;
                        long time = atNine(due);
                        if (deliver && time <= now.toEpochMilli()) {
                            post(context, rule, key, due);
                            delivered.add(key);
                        } else {
                            next = Math.min(next, time);
                            break;
                        }
                    }
                }
            }

            prefs.edit().putString("postponed", postponed.toString())
                .putString("delivered", new JSONArray(delivered).toString()).commit();
            if (next == Long.MAX_VALUE) alarms.cancel(alarm);
            else alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, Math.max(next, now.toEpochMilli() + 1000), alarm);
        } catch (JSONException | IllegalArgumentException ignored) {
            alarms.cancel(alarm);
        }
    }

    private static Map<String, Rule> rules(String snapshot) throws JSONException {
        JSONArray array = new JSONObject(snapshot).optJSONArray("rules");
        Map<String, Rule> rules = new HashMap<>();
        if (array == null) return rules;
        for (int i = 0; i < array.length(); i++) {
            Rule rule = Rule.from(array.getJSONObject(i), LocalDate.now());
            rules.put(rule.id, rule);
        }
        return rules;
    }

    private static Rule ruleFor(Map<String, Rule> rules, String key) {
        int split = key.lastIndexOf('@');
        if (split < 1) return null;
        Rule rule = rules.get(key.substring(0, split));
        LocalDate due = dueIn(key);
        return rule != null && due.equals(rule.nextOnOrAfter(due)) ? rule : null;
    }

    private static LocalDate dueIn(String key) {
        return date(key.substring(key.lastIndexOf('@') + 1));
    }

    private static Set<String> paid(String snapshot) throws JSONException {
        JSONArray values = new JSONObject(snapshot).optJSONArray("paid");
        return values != null ? keys(values) : Collections.emptySet();
    }

    private static Set<String> keys(JSONArray values) throws JSONException {
        Set<String> result = new HashSet<>();
        for (int i = 0; i < values.length(); i++) result.add(values.getString(i));
        return result;
    }

    private static LocalDate date(String value) {
        try {
            LocalDate date = LocalDate.parse(value);
            if (date.getYear() < 2000 || date.isAfter(END)) throw new IllegalArgumentException("Date outside ledger");
            return date;
        } catch (java.time.DateTimeException error) {
            throw new IllegalArgumentException("Invalid date", error);
        }
    }

    private static LocalDate localDate(Instant time) {
        return time.atZone(ZoneId.systemDefault()).toLocalDate();
    }

    private static long atNine(LocalDate day) {
        return day.atTime(9, 0).atZone(ZoneId.systemDefault()).toInstant().toEpochMilli();
    }

    private static void post(Context context, Rule rule, String key, LocalDate due) {
        PendingIntent launch = PendingIntent.getActivity(context, 0,
            new Intent(context, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP),
            PendingIntent.FLAG_IMMUTABLE);
        String type = switch (rule.kind) {
            case "statement" -> "Hesap kesimi";
            case "card" -> "Kart son ödemesi";
            case "subscription" -> "Abonelik yenilemesi";
            default -> "Ödeme vadesi";
        };
        Notification notification = new Notification.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_reminder)
            .setContentTitle(rule.title)
            .setContentText(type + " · " + DATE_TEXT.format(due))
            .setCategory(Notification.CATEGORY_REMINDER)
            .setVisibility(Notification.VISIBILITY_PRIVATE)
            .setContentIntent(launch)
            .setAutoCancel(true)
            .addAction(new Notification.Action.Builder(null, "1 saat ertele", action(context, rule.id, due, HOUR)).build())
            .addAction(new Notification.Action.Builder(null, "Yarına ertele", action(context, rule.id, due, TOMORROW)).build())
            .build();
        try {
            context.getSystemService(NotificationManager.class).notify(key, 1, notification);
        } catch (SecurityException ignored) {
            // The permission may have been revoked since the scheduler checked it.
        }
    }

    private static PendingIntent action(Context context, String id, LocalDate date, String action) {
        Uri key = new Uri.Builder().scheme("vade-reminder").appendPath(id).appendPath(date.toString()).build();
        Intent intent = new Intent(context, ReminderReceiver.class).setAction(action).setData(key)
            .putExtra("id", id).putExtra("date", date.toString());
        return PendingIntent.getBroadcast(context, 0, intent,
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private static final class Rule {
        final String id;
        final String title;
        final LocalDate start;
        final String period;
        final String kind;
        final LocalDate first;

        private Rule(String id, String title, LocalDate start, String period, String kind, LocalDate first) {
            this.id = id;
            this.title = title;
            this.start = start;
            this.period = period;
            this.kind = kind;
            this.first = first;
        }

        static Rule from(JSONObject source, LocalDate fallback) throws JSONException {
            String id = source.getString("id");
            String title = source.getString("title");
            String period = source.getString("period");
            String kind = source.getString("kind");
            if (!id.matches("[A-Za-z0-9_-]{1,80}(:statement)?") || title.trim().isEmpty() || title.length() > 70 ||
                !period.matches("once|weekly|monthly|quarterly|yearly") ||
                !kind.matches("payment|subscription|card|statement")) {
                throw new IllegalArgumentException("Invalid reminder");
            }
            return new Rule(id, title, date(source.getString("start")), period, kind,
                date(source.optString("first", fallback.toString())));
        }

        LocalDate nextOnOrAfter(LocalDate from) {
            if (from.isAfter(END)) return null;
            if (!from.isAfter(start)) return start;
            if ("once".equals(period)) return null;
            LocalDate candidate;
            if ("weekly".equals(period)) {
                candidate = start.plusWeeks((ChronoUnit.DAYS.between(start, from) + 6) / 7);
            } else {
                int step = "monthly".equals(period) ? 1 : "quarterly".equals(period) ? 3 : 12;
                long months = ChronoUnit.MONTHS.between(YearMonth.from(start), YearMonth.from(from));
                long jumped = months / step * step;
                candidate = start.plusMonths(jumped);
                if (candidate.isBefore(from)) candidate = start.plusMonths(jumped + step);
            }
            return candidate.isAfter(END) ? null : candidate;
        }
    }
}
