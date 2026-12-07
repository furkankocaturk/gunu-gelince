package app.vadedefteri;

import android.app.Activity;
import android.app.Instrumentation;
import android.app.Notification;
import android.app.NotificationManager;
import android.content.ContentValues;
import android.content.Intent;
import android.content.IntentFilter;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;
import android.os.Bundle;
import android.os.SystemClock;
import android.service.notification.StatusBarNotification;
import android.view.MotionEvent;
import android.view.ViewGroup;
import org.json.JSONArray;
import org.json.JSONObject;
import android.webkit.WebView;

import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

public final class SmokeInstrumentation extends Instrumentation {
    private boolean verifyUpgrade;
    @Override
    public void onCreate(Bundle arguments) {
        super.onCreate(arguments);
        verifyUpgrade = arguments != null && "yes".equals(arguments.getString("upgrade"));
        start();
    }

    @Override
    public void onStart() {
        Bundle result = new Bundle();
        try {
            verifyLedger();
            result.putString("stream", "\nAPK: AMOLED, ödeme, kayıt kalıcılığı, kredi kartı, arka plan bildirimi ve erteleme başarılı.\n");
            finish(Activity.RESULT_OK, result);
        } catch (Exception | AssertionError error) {
            result.putString("stream", "\nAPK testi başarısız: " + error.getMessage() + "\n");
            finish(Activity.RESULT_CANCELED, result);
        }
    }

    private void verifyLedger() throws Exception {
        Activity activity = launch();
        WebView web = getWebView(activity);
        until(web, "!!document.querySelector('[data-action=mode]')");
        if (verifyUpgrade) {
            evaluate(web, "location.hash = 'gecmis'");
            try {
                until(web, "document.querySelector('.rows')?.innerText.includes('Android test kaydı')");
            } catch (AssertionError error) {
                throw new AssertionError("Eski sürüm ödeme geçmişi bulunamadı. " + evaluate(web, """
                    ({title: document.title, count: JSON.parse(localStorage.getItem('vade-defteri/1') || '{}').paid?.length, mode: document.querySelector('#mode')?.innerText})
                    """));
            }
        }
        evaluate(web, "localStorage.clear()");
        runOnMainSync(activity::finish);
        waitForIdleSync();
        activity = launch();
        web = getWebView(activity);
        until(web, """
            document.querySelector('#mode')?.innerText.includes('Kişisel defter') &&
            document.querySelector('h1')?.innerText === 'Ödeme takvimi' &&
            getComputedStyle(document.body).backgroundColor === 'rgb(0, 0, 0)'
            """);
        evaluate(web, """
            document.querySelector('[data-action=add]').click();
            const form = document.querySelector('#edit-form');
            form.elements.name.value = 'Android test kaydı';
            form.elements.amount.value = '185,50';
            form.requestSubmit();
            """);
        try {
            until(web, "document.querySelector('.rows')?.innerText.includes('Android test kaydı')");
        } catch (AssertionError error) {
            throw new AssertionError("Yeni ödeme eklenemedi. " + evaluate(web, """
                ({mode: document.querySelector('#mode')?.innerText, error: document.querySelector('#edit-error')?.textContent,
                  invalid: [...document.querySelector('#edit-form').elements].filter(element => !element.checkValidity()).map(element => element.name),
                  open: document.querySelector('#editor')?.open, route: location.hash})
                """));
        }
        evaluate(web, """
            document.querySelector('[data-action=pay]').click();
            location.hash = 'gecmis';
            """);
        until(web, "document.querySelector('.rows')?.innerText.includes('Ödendi')");
        runOnMainSync(activity::finish);
        waitForIdleSync();
        Activity reopened = launch();
        WebView fresh = getWebView(reopened);
        until(fresh, "document.querySelector('#mode')?.innerText.includes('Kişisel defter')");
        evaluate(fresh, "location.hash = 'gecmis'");
        until(fresh, """
            document.querySelector('.rows')?.innerText.includes('Android test kaydı') &&
            document.querySelector('.row-price')?.textContent === '₺185,50'
            """);
        if (Build.VERSION.SDK_INT >= 29) verifyBackup(fresh);
        verifyCardReminders(reopened, fresh);
    }

    private void verifyCardReminders(Activity activity, WebView web) throws Exception {
        if (!ReminderReceiver.enabled(getTargetContext())) throw new AssertionError("Bildirim izni gerekli.");
        evaluate(web, "location.hash = 'takvim'");
        until(web, "!!document.querySelector('[data-action=add]')");
        evaluate(web, """
            document.querySelector('[data-action=add]').click();
            document.querySelector('input[name=kind][value=card]').click();
            const form = document.querySelector('#edit-form');
            form.elements.name.value = 'Test banka kartı';
            form.elements.statement.value = form.elements.start.value;
            form.requestSubmit();
            """);
        until(web, """
            document.querySelector('.rows')?.innerText.includes('Hesap kesimi') &&
            document.querySelector('.rows')?.innerText.includes('Kart son ödeme') &&
            document.querySelector('.rows')?.innerText.includes('Tutar belirsiz')
            """);
        runOnMainSync(() -> activity.moveTaskToBack(true));
        Instant nine = LocalDate.now().atTime(9, 0).atZone(ZoneId.systemDefault()).toInstant();
        if (Instant.now().isBefore(nine)) ReminderReceiver.refresh(getTargetContext(), nine.plusSeconds(1), true);
        StatusBarNotification payment = waitForNotification("Kart son ödemesi");
        waitForNotification("Hesap kesimi");
        long started = System.currentTimeMillis();
        payment.getNotification().actions[0].actionIntent.send();
        JSONObject delays = null;
        long when = 0;
        for (int i = 0; i < 30 && when == 0; i++) {
            SystemClock.sleep(100);
            delays = new JSONObject(ReminderReceiver.postponed(getTargetContext()));
            when = delays.optLong(payment.getTag());
        }
        if (when < started + 3_590_000 || when > started + 3_620_000) {
            throw new AssertionError("Bildirim bir saat ertelenmedi.");
        }
        if (findNotification("Kart son ödemesi") != null) throw new AssertionError("Ertelenen bildirim kapanmadı.");
        ReminderReceiver.refresh(getTargetContext(), Instant.ofEpochMilli(when).plus(1, ChronoUnit.SECONDS), true);
        waitForNotification("Kart son ödemesi");

        runOnMainSync(() -> activity.startActivity(new Intent(activity, MainActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)));
        until(web, "!!document.querySelector('[data-action=snooze]')");
        evaluate(web, """
            document.querySelector('[data-action=snooze]:not([data-reminder$=":statement"])').click();
            document.querySelector('[data-action=snooze-tomorrow]').click();
            """);
        until(web, "document.querySelector('#notice')?.innerText.includes('Vade değişmedi')");
        if (!new JSONObject(ReminderReceiver.postponed(getTargetContext())).has(payment.getTag())) {
            throw new AssertionError("Uygulama içi erteleme saklanmadı.");
        }
        runOnMainSync(activity::finish);
    }

    private StatusBarNotification waitForNotification(String prefix) {
        for (int i = 0; i < 90; i++) {
            StatusBarNotification notification = findNotification(prefix);
            if (notification != null) return notification;
            SystemClock.sleep(200);
        }
        throw new AssertionError("Bildirim ulaşmadı: " + prefix);
    }

    private StatusBarNotification findNotification(String prefix) {
        var manager = getTargetContext().getSystemService(NotificationManager.class);
        for (var active : manager.getActiveNotifications()) {
            CharSequence text = active.getNotification().extras.getCharSequence(Notification.EXTRA_TEXT);
            if (text != null && text.toString().startsWith(prefix)) return active;
        }
        return null;
    }

    private void verifyBackup(WebView web) throws Exception {
        var resolver = getTargetContext().getContentResolver();
        ContentValues values = new ContentValues();
        values.put(MediaStore.Downloads.DISPLAY_NAME, "vade-android-test-" + System.nanoTime() + ".json");
        values.put(MediaStore.Downloads.MIME_TYPE, "application/json");
        Uri file = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
        if (file == null) throw new AssertionError("Test yedeği oluşturulamadı.");
        try {
            try (OutputStream seed = resolver.openOutputStream(file, "w")) {
                if (seed == null) throw new AssertionError("Test dosyası açılamadı.");
                seed.write(0);
            }
            evaluate(web, "document.querySelector('[data-action=tools]').click()");
            documentResult(web, Intent.ACTION_CREATE_DOCUMENT, "application/json", file, "export-backup");
            boolean written = false;
            for (int tryCount = 0; tryCount < 40; tryCount++) {
                try (InputStream stream = resolver.openInputStream(file)) {
                    if (stream != null && new String(stream.readAllBytes(), StandardCharsets.UTF_8)
                        .contains("Android test kaydı")) {
                        written = true;
                        break;
                    }
                }
                SystemClock.sleep(100);
            }
            if (!written) throw new AssertionError("Android yedek dosyasına yazmadı.");

            documentResult(web, Intent.ACTION_OPEN_DOCUMENT, "*/*", file, "import-backup");
            until(web, "document.querySelector('#confirm')?.open");
            evaluate(web, "document.querySelector('#confirm-button').click()");
            until(web, "document.querySelector('#notice')?.innerText.includes('Yedek yüklendi.')");
        } finally {
            resolver.delete(file, null, null);
        }
    }

    private void documentResult(WebView web, String action, String type, Uri file, String trigger) throws Exception {
        IntentFilter filter = new IntentFilter(action);
        filter.addCategory(Intent.CATEGORY_OPENABLE);
        filter.addDataType(type);
        ActivityMonitor monitor = addMonitor(filter,
            new ActivityResult(Activity.RESULT_OK, new Intent().setData(file)), true);
        try {
            touchButton(web, trigger);
            for (int attempt = 0; attempt < 40; attempt++) {
                if (monitor.getHits() > 0) return;
                SystemClock.sleep(100);
            }
            throw new AssertionError("Android dosya işlemini başlatmadı: " + trigger);
        } finally {
            removeMonitor(monitor);
        }
    }

    private void touchButton(WebView web, String trigger) throws Exception {
        String bounds = evaluate(web, """
            (() => {
                const button = document.querySelector('[data-action=%s]');
                button.scrollIntoView({block:'center'});
                const rect = button.getBoundingClientRect();
                return [(rect.left + rect.width / 2) * devicePixelRatio,
                    (rect.top + rect.height / 2) * devicePixelRatio];
            })()
            """.formatted(trigger));
        JSONArray point = new JSONArray(bounds);
        int[] location = new int[2];
        runOnMainSync(() -> web.getLocationOnScreen(location));
        float x = location[0] + (float) point.getDouble(0);
        float y = location[1] + (float) point.getDouble(1);
        long time = SystemClock.uptimeMillis();
        MotionEvent down = MotionEvent.obtain(time, time, MotionEvent.ACTION_DOWN, x, y, 0);
        MotionEvent up = MotionEvent.obtain(time, time + 15, MotionEvent.ACTION_UP, x, y, 0);
        try {
            sendPointerSync(down);
            sendPointerSync(up);
        } finally {
            down.recycle();
            up.recycle();
        }
    }

    private Activity launch() {
        Intent intent = new Intent(Intent.ACTION_MAIN)
            .setClassName(getTargetContext().getPackageName(), "app.vadedefteri.MainActivity")
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        return startActivitySync(intent);
    }

    private WebView getWebView(Activity activity) {
        AtomicReference<WebView> result = new AtomicReference<>();
        runOnMainSync(() -> {
            ViewGroup content = activity.findViewById(android.R.id.content);
            ViewGroup container = (ViewGroup) content.getChildAt(0);
            result.set((WebView) container.getChildAt(0));
        });
        return result.get();
    }

    private String evaluate(WebView web, String script) throws Exception {
        AtomicReference<String> result = new AtomicReference<>();
        CountDownLatch done = new CountDownLatch(1);
        runOnMainSync(() -> web.evaluateJavascript(script, value -> {
            result.set(value);
            done.countDown();
        }));
        if (!done.await(8, TimeUnit.SECONDS)) throw new AssertionError("Web ekranı yanıt vermedi.");
        return result.get();
    }

    private void until(WebView web, String condition) throws Exception {
        for (int attempt = 0; attempt < 80; attempt++) {
            if ("true".equals(evaluate(web, condition))) return;
            SystemClock.sleep(125);
        }
        throw new AssertionError("Beklenen ekran oluşmadı: " + condition);
    }
}
