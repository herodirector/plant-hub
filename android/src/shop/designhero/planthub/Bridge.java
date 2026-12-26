package shop.designhero.planthub;

import android.Manifest;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCallback;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothProfile;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanRecord;
import android.bluetooth.le.ScanResult;
import android.bluetooth.le.ScanSettings;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelUuid;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import org.json.JSONObject;

/** Commands from the page. Everything here runs on the main thread. */
class Bridge {
  static final ParcelUuid MI = ParcelUuid.fromString("0000fe95-0000-1000-8000-00805f9b34fb");
  final MainActivity act;
  final Handler main = new Handler(Looper.getMainLooper());
  final Map<Integer, String[]> waiting = new HashMap<Integer, String[]>();
  int reqNo = 100;
  BluetoothLeScanner scanner;
  BluetoothGatt gatt;
  String pending; // the page's id of the Bluetooth step that is running
  boolean ready;
  int tries;
  TextToSpeech tts;
  boolean ttsReady;
  SpeechRecognizer ear;
  final Billing billing = new Billing(this);

  Bridge(MainActivity a) { act = a; }

  // ---- answers ----
  void js(String fn, Object... a) {
    StringBuilder s = new StringBuilder("window.PHApp&&PHApp." + fn + "(");
    for (int i = 0; i < a.length; i++) {
      if (i > 0) s.append(',');
      s.append(a[i] == null ? "null" : a[i] instanceof String ? JSONObject.quote((String) a[i]) : a[i].toString());
    }
    if (act.trusted) act.web.evaluateJavascript(s.append(")").toString().replace("\u2028", " ").replace("\u2029", " "), null);
  }
  void ok(String id, String v) { js("reply", id, true, v); }
  void bad(String id, String v) { js("reply", id, false, v); }
  void step(boolean good, String v) { String id = pending; pending = null; if (id != null) { if (good) ok(id, v); else bad(id, v); } }

  void call(String id, String cmd, String args) {
    try {
      JSONObject a = new JSONObject(args);
      if (cmd.equals("scan") && a.optBoolean("quiet") && !mayScan()) bad(id, "not now"); // listening by itself must never bring up a question
      else if (cmd.equals("scan") || cmd.equals("connect")) { if (bluetoothOk(id, cmd, args)) { if (cmd.equals("scan")) scan(id); else connect(id, a.getString("mac"), 0); } }
      else if (cmd.equals("scanstop")) { scanStop(); ok(id, ""); }
      else if (cmd.equals("disconnect")) { drop(); ok(id, ""); }
      else if (cmd.equals("read") || cmd.equals("write")) use(id, a, cmd.equals("write"));
      else if (cmd.equals("say")) say(id, a);
      else if (cmd.equals("hush")) { if (tts != null) tts.stop(); ok(id, ""); }
      else if (cmd.equals("listen")) { if (granted(id, cmd, args, Manifest.permission.RECORD_AUDIO)) listen(id, a.optString("lang", "en-US")); }
      else if (cmd.equals("mayremind")) { if (Build.VERSION.SDK_INT < 33 || granted(id, cmd, args, Manifest.permission.POST_NOTIFICATIONS)) ok(id, ""); }
      else if (cmd.equals("remind")) { Reminder.keep(act, a.getJSONArray("list")); ok(id, ""); }
      else if (cmd.equals("prices")) billing.prices(id);
      else if (cmd.equals("buy")) billing.buy(id, a.getString("plan"), a.getString("account"));
      else if (cmd.equals("owned")) billing.owned(id, a.getString("account"));
      else if (cmd.equals("listenstop")) { deaf(); ok(id, ""); }
      else bad(id, "unknown command");
    } catch (SecurityException e) { bad(id, "Allow Nearby devices for Plant Hub in the phone settings."); }
    catch (Exception e) { bad(id, String.valueOf(e.getMessage())); }
  }

  // ---- permissions ----
  boolean granted(String id, String cmd, String args, String... perms) {
    List<String> need = new ArrayList<String>();
    for (String p : perms) if (act.checkSelfPermission(p) != PackageManager.PERMISSION_GRANTED) need.add(p);
    if (need.isEmpty()) return true;
    int n = reqNo++;
    waiting.put(n, new String[]{id, cmd, args});
    act.requestPermissions(need.toArray(new String[0]), n);
    return false;
  }
  void permission(int req, int[] r) {
    String[] w = waiting.remove(req);
    if (w == null) return;
    boolean all = r.length > 0;
    for (int x : r) all &= x == PackageManager.PERMISSION_GRANTED;
    if (all) call(w[0], w[1], w[2]);
    else bad(w[0], w[1].equals("listen") ? "not-allowed" : "Plant Hub needs your permission to find sensors. Allow it in the phone settings, under Apps, Plant Hub, Permissions.");
  }
  BluetoothAdapter adapter() { return ((BluetoothManager) act.getSystemService(Context.BLUETOOTH_SERVICE)).getAdapter(); }
  boolean mayScan() {
    BluetoothAdapter a = adapter();
    if (Build.VERSION.SDK_INT >= 31) {
      if (act.checkSelfPermission(Manifest.permission.BLUETOOTH_SCAN) != PackageManager.PERMISSION_GRANTED || act.checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED) return false;
    } else if (act.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED
        || Build.VERSION.SDK_INT >= 28 && !((LocationManager) act.getSystemService(Context.LOCATION_SERVICE)).isLocationEnabled()) return false;
    return a != null && a.isEnabled() && scanner == null && gatt == null;
  }
  boolean bluetoothOk(String id, String cmd, String args) {
    boolean go = Build.VERSION.SDK_INT >= 31 ? granted(id, cmd, args, Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT)
        : granted(id, cmd, args, Manifest.permission.ACCESS_FINE_LOCATION);
    if (!go) return false;
    BluetoothAdapter a = adapter();
    if (a == null) { bad(id, "This phone has no Bluetooth."); return false; }
    if (!a.isEnabled()) {
      act.startActivity(new Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE));
      bad(id, "Bluetooth was off. Turn it on, then try again.");
      return false;
    }
    if (Build.VERSION.SDK_INT >= 28 && Build.VERSION.SDK_INT < 31 && !((LocationManager) act.getSystemService(Context.LOCATION_SERVICE)).isLocationEnabled()) {
      bad(id, "Turn on Location on this phone. Android needs it to find sensors.");
      return false;
    }
    return true;
  }

  // ---- detector ----
  final ScanCallback heard = new ScanCallback() {
    @Override public void onScanResult(int t, ScanResult r) {
      ScanRecord rec = r.getScanRecord();
      byte[] d = rec == null ? null : rec.getServiceData(MI);
      if (d != null) js("heard", r.getDevice().getAddress(), r.getRssi(), hex(d));
    }
    @Override public void onScanFailed(int e) { js("scanfail", "The phone could not search (" + e + "). Turn Bluetooth off and on."); }
  };
  void scan(String id) {
    scanStop();
    scanner = adapter().getBluetoothLeScanner();
    if (scanner == null) { bad(id, "Bluetooth is not ready. Try again."); return; }
    scanner.startScan(null, new ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build(), heard);
    act.awake(true);
    ok(id, "");
  }
  void scanStop() {
    if (scanner != null) try { scanner.stopScan(heard); } catch (Exception e) { }
    scanner = null;
    act.awake(false);
  }

  // ---- one sensor, by its number ----
  void connect(final String id, final String mac, int n) {
    drop();
    pending = id; ready = false; tries = n;
    BluetoothDevice d = adapter().getRemoteDevice(mac);
    act.awake(true);
    gatt = d.connectGatt(act, false, new BluetoothGattCallback() {
      @Override public void onConnectionStateChange(final BluetoothGatt g, final int status, final int st) {
        main.post(new Runnable() { public void run() {
          if (g != gatt) { g.close(); return; }
          if (st == BluetoothProfile.STATE_CONNECTED && status == BluetoothGatt.GATT_SUCCESS) {
            main.postDelayed(new Runnable() { public void run() { if (g == gatt && !g.discoverServices()) { step(false, "could not look inside the sensor"); drop(); } } }, 300);
          } else if (st == BluetoothProfile.STATE_DISCONNECTED) {
            boolean again = !ready && pending != null && tries < 2;
            String me = pending;
            if (again) { pending = null; try { connect(me, mac, tries + 1); } catch (Exception e) { bad(me, "no answer"); } }
            else { step(false, ready ? "the sensor hung up" : "no answer, move closer"); drop(); }
          }
        } });
      }
      @Override public void onServicesDiscovered(final BluetoothGatt g, final int status) {
        main.post(new Runnable() { public void run() { if (g != gatt) return; ready = status == BluetoothGatt.GATT_SUCCESS; step(ready, ready ? "" : "could not look inside the sensor"); } });
      }
      @Override public void onCharacteristicRead(final BluetoothGatt g, BluetoothGattCharacteristic c, final int status) {
        final byte[] v = c.getValue() == null ? new byte[0] : c.getValue().clone();
        main.post(new Runnable() { public void run() { if (g == gatt) step(status == BluetoothGatt.GATT_SUCCESS, status == BluetoothGatt.GATT_SUCCESS ? hex(v) : "read failed " + status); } });
      }
      @Override public void onCharacteristicWrite(final BluetoothGatt g, BluetoothGattCharacteristic c, final int status) {
        main.post(new Runnable() { public void run() { if (g == gatt) step(status == BluetoothGatt.GATT_SUCCESS, "write " + status); } });
      }
    }, BluetoothDevice.TRANSPORT_LE);
  }
  void use(String id, JSONObject a, boolean write) throws Exception {
    if (gatt == null || !ready) { bad(id, "not connected"); return; }
    if (pending != null) { bad(id, "busy"); return; }
    BluetoothGattService s = gatt.getService(UUID.fromString(a.getString("svc")));
    BluetoothGattCharacteristic c = s == null ? null : s.getCharacteristic(UUID.fromString(a.getString("ch")));
    if (c == null) { bad(id, "this does not look like a plant sensor"); return; }
    pending = id;
    boolean sent;
    if (write) { c.setWriteType(BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT); c.setValue(bytes(a.getString("hex"))); sent = gatt.writeCharacteristic(c); }
    else sent = gatt.readCharacteristic(c);
    if (!sent) step(false, "the sensor is busy");
  }
  void drop() {
    BluetoothGatt g = gatt;
    gatt = null; ready = false;
    step(false, "stopped");
    if (g != null) { try { g.disconnect(); } catch (Exception e) { } g.close(); }
    if (scanner == null) act.awake(false);
  }

  // ---- speech ----
  void say(final String id, final JSONObject a) {
    if (tts == null) {
      tts = new TextToSpeech(act, new TextToSpeech.OnInitListener() {
        public void onInit(final int st) { main.post(new Runnable() { public void run() {
          ttsReady = st == TextToSpeech.SUCCESS && tts != null;
          if (ttsReady) speak(id, a); else bad(id, "no voice on this phone");
        } }); }
      });
      return;
    }
    if (ttsReady) speak(id, a); else bad(id, "no voice on this phone");
  }
  void speak(String id, JSONObject a) {
    tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
      public void onStart(String u) { }
      public void onDone(final String u) { main.post(new Runnable() { public void run() { ok(u, ""); } }); }
      public void onError(final String u) { main.post(new Runnable() { public void run() { bad(u, "voice"); } }); }
      @Override public void onStop(final String u, boolean i) { onError(u); }
    });
    tts.setLanguage(Locale.forLanguageTag(a.optString("lang", "en-US")));
    tts.setPitch((float) a.optDouble("pitch", 1));
    tts.setSpeechRate((float) a.optDouble("rate", 1));
    tts.speak(a.optString("text"), TextToSpeech.QUEUE_ADD, null, id);
  }
  void listen(final String id, String lang) {
    deaf();
    if (!SpeechRecognizer.isRecognitionAvailable(act)) { bad(id, "service-not-allowed"); return; }
    ear = SpeechRecognizer.createSpeechRecognizer(act);
    ear.setRecognitionListener(new RecognitionListener() {
      void text(Bundle b) { ArrayList<String> l = b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION); if (l != null && !l.isEmpty() && l.get(0).length() > 0) js("words", id, l.get(0)); }
      public void onPartialResults(Bundle b) { text(b); }
      public void onResults(Bundle b) { text(b); deaf(); ok(id, ""); }
      public void onError(int e) {
        deaf();
        bad(id, e == SpeechRecognizer.ERROR_NO_MATCH || e == SpeechRecognizer.ERROR_SPEECH_TIMEOUT ? "no-speech" : e == SpeechRecognizer.ERROR_NETWORK || e == SpeechRecognizer.ERROR_NETWORK_TIMEOUT ? "network"
            : e == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS ? "not-allowed" : e == SpeechRecognizer.ERROR_AUDIO ? "audio-capture" : "error " + e);
      }
      public void onReadyForSpeech(Bundle b) { }
      public void onBeginningOfSpeech() { }
      public void onRmsChanged(float v) { }
      public void onBufferReceived(byte[] b) { }
      public void onEndOfSpeech() { }
      public void onEvent(int t, Bundle b) { }
    });
    ear.startListening(new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
        .putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang).putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true));
  }
  void deaf() { if (ear != null) { ear.destroy(); ear = null; } }

  void stopAll() { scanStop(); drop(); deaf(); if (tts != null) tts.stop(); }
  void close() { stopAll(); billing.close(); if (tts != null) tts.shutdown(); tts = null; }

  static String hex(byte[] b) { StringBuilder s = new StringBuilder(); for (byte x : b) s.append(String.format("%02x", x & 255)); return s.toString(); }
  static byte[] bytes(String h) { byte[] b = new byte[h.length() / 2]; for (int i = 0; i < b.length; i++) b[i] = (byte) Integer.parseInt(h.substring(2 * i, 2 * i + 2), 16); return b; }
}
