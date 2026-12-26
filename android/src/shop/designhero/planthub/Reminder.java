package shop.designhero.planthub;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import org.json.JSONArray;
import org.json.JSONObject;

/** Water reminders. The page hands over a list of days, this shows each message on its day, also when the app is closed. */
public class Reminder extends BroadcastReceiver {
  static final long LATE = 36L * 3600 * 1000; // a phone that was off shows yesterday's message, not older ones

  static SharedPreferences box(Context c) { return c.getSharedPreferences("reminders", Context.MODE_PRIVATE); }

  /** Replaces everything planned before. */
  static void keep(Context c, JSONArray list) {
    box(c).edit().putString("list", list.toString()).apply();
    next(c);
  }

  static PendingIntent wake(Context c) {
    return PendingIntent.getBroadcast(c, 1, new Intent(c, Reminder.class), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
  }

  static void next(Context c) {
    AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
    long first = Long.MAX_VALUE;
    try {
      JSONArray l = new JSONArray(box(c).getString("list", "[]"));
      for (int i = 0; i < l.length(); i++) first = Math.min(first, l.getJSONObject(i).getLong("at"));
    } catch (Exception e) { return; }
    if (first == Long.MAX_VALUE) am.cancel(wake(c));
    else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, Math.max(first, System.currentTimeMillis() + 1000), wake(c)); // a few minutes early or late is fine
  }

  @Override public void onReceive(Context c, Intent in) {
    long now = System.currentTimeMillis();
    try {
      JSONArray l = new JSONArray(box(c).getString("list", "[]")), rest = new JSONArray();
      for (int i = 0; i < l.length(); i++) {
        JSONObject o = l.getJSONObject(i);
        long at = o.getLong("at");
        if (at > now) rest.put(o);
        else if (now - at < LATE) show(c, o.optString("title"), o.optString("text"));
      }
      box(c).edit().putString("list", rest.toString()).commit();
    } catch (Exception e) { box(c).edit().remove("list").commit(); }
    next(c);
  }

  static void show(Context c, String title, String text) {
    NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
    nm.createNotificationChannel(new NotificationChannel("water", "Water reminders", NotificationManager.IMPORTANCE_DEFAULT));
    PendingIntent open = PendingIntent.getActivity(c, 2, new Intent(c, MainActivity.class), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    nm.notify(title.hashCode(), new Notification.Builder(c, "water").setSmallIcon(R.drawable.icon_note).setContentTitle(title).setContentText(text)
        .setStyle(new Notification.BigTextStyle().bigText(text)).setContentIntent(open).setAutoCancel(true).build());
  }
}
