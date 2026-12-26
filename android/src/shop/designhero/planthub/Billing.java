package shop.designhero.planthub;

import com.android.billingclient.api.AccountIdentifiers;
import com.android.billingclient.api.BillingClient;
import com.android.billingclient.api.BillingClient.BillingResponseCode;
import com.android.billingclient.api.BillingClient.ProductType;
import com.android.billingclient.api.BillingClientStateListener;
import com.android.billingclient.api.BillingFlowParams;
import com.android.billingclient.api.BillingFlowParams.ProductDetailsParams;
import com.android.billingclient.api.BillingResult;
import com.android.billingclient.api.PendingPurchasesParams;
import com.android.billingclient.api.ProductDetails;
import com.android.billingclient.api.ProductDetailsResponseListener;
import com.android.billingclient.api.Purchase;
import com.android.billingclient.api.PurchasesResponseListener;
import com.android.billingclient.api.PurchasesUpdatedListener;
import com.android.billingclient.api.QueryProductDetailsParams;
import com.android.billingclient.api.QueryProductDetailsResult;
import com.android.billingclient.api.QueryPurchasesParams;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** The yearly plans, sold by Google Play. The app only fetches the receipt: the server asks Google whether it is real, and confirms it. */
class Billing implements PurchasesUpdatedListener {
  static final String PLUS = "plus_year", PRO = "pro_year";
  static final String AWAY = "Google Play did not answer. Try again in a minute.";
  final Bridge to;
  BillingClient play;
  List<Runnable> queue; // steps that wait for the connection
  String buying, want; // the page's id of the purchase on screen, and the product it is for

  interface Got<T> { void got(T v); }

  Billing(Bridge b) { to = b; }

  // ---- what the page asks ----
  void prices(final String id) {
    ready(id, new Runnable() { public void run() { products(id, new Got<List<ProductDetails>>() { public void got(List<ProductDetails> l) {
      try {
        JSONObject o = new JSONObject();
        for (ProductDetails d : l) {
          ProductDetails.SubscriptionOfferDetails y = yearly(d);
          if (y != null) o.put(d.getProductId().equals(PRO) ? "pro" : "plus", price(y));
        }
        if (o.length() == 2) to.ok(id, o.toString()); else to.bad(id, "The plans are not on sale yet.");
      } catch (JSONException e) { to.bad(id, AWAY); }
    } }); } });
  }

  /** The receipts of this person, the best plan first */
  void owned(final String id, final String account) {
    ready(id, new Runnable() { public void run() { purchases(id, new Got<List<Purchase>>() { public void got(List<Purchase> l) {
      JSONArray a = new JSONArray();
      for (String product : new String[]{PRO, PLUS}) for (Purchase p : l)
        if (paid(p) && p.getProducts().contains(product) && account.equals(owner(p))) a.put(p.getPurchaseToken());
      to.ok(id, a.toString());
    } }); } });
  }

  void buy(final String id, String plan, final String account) {
    if (buying != null) { to.bad(id, "Google Play is already open."); return; }
    if (account.isEmpty() || !plan.equals("plus") && !plan.equals("pro")) { to.bad(id, "Unknown plan"); return; }
    final String product = plan.equals("pro") ? PRO : PLUS;
    ready(id, new Runnable() { public void run() { products(id, new Got<List<ProductDetails>>() { public void got(List<ProductDetails> l) {
      ProductDetails d = null;
      for (ProductDetails x : l) if (x.getProductId().equals(product)) d = x;
      if (d == null || yearly(d) == null) { to.bad(id, "This plan is not on sale yet."); return; }
      final ProductDetails item = d;
      purchases(id, new Got<List<Purchase>>() { public void got(List<Purchase> have) { open(id, item, have, account); } });
    } }); } });
  }

  private void open(String id, ProductDetails item, List<Purchase> have, String account) {
    if (buying != null) { to.bad(id, "Google Play is already open."); return; }
    String product = item.getProductId();
    Purchase plus = null;
    for (Purchase p : have) {
      if (!p.getProducts().contains(PLUS) && !p.getProducts().contains(PRO)) continue;
      if (!account.equals(owner(p))) { to.bad(id, "This Google Play account already pays for another Plant Hub sign-in."); return; }
      if (!paid(p)) { to.bad(id, "Your last payment is still being checked by Google Play."); return; }
      if (p.getProducts().contains(product)) { to.ok(id, p.getPurchaseToken()); return; } // paid before, but the server never heard of it
      if (p.getProducts().contains(PRO)) { to.bad(id, "You already have Pro."); return; }
      plus = p;
    }
    ProductDetailsParams.Builder one = ProductDetailsParams.newBuilder().setProductDetails(item).setOfferToken(yearly(item).getOfferToken());
    BillingFlowParams.Builder f = BillingFlowParams.newBuilder().setObfuscatedAccountId(account);
    if (plus != null) { // from Plus to Pro: only the difference for the rest of the year is charged now
      one.setSubscriptionProductReplacementParams(ProductDetailsParams.SubscriptionProductReplacementParams.newBuilder().setOldProductId(PLUS)
          .setReplacementMode(ProductDetailsParams.SubscriptionProductReplacementParams.ReplacementMode.CHARGE_PRORATED_PRICE).build());
      f.setSubscriptionUpdateParams(BillingFlowParams.SubscriptionUpdateParams.newBuilder().setOldPurchaseToken(plus.getPurchaseToken()).build());
    }
    buying = id; want = product;
    BillingResult r = play.launchBillingFlow(to.act, f.setProductDetailsParamsList(Arrays.asList(one.build())).build());
    if (r.getResponseCode() != BillingResponseCode.OK) done(false, words(r));
  }

  @Override public void onPurchasesUpdated(final BillingResult r, final List<Purchase> l) {
    to.main.post(new Runnable() { public void run() {
      if (r.getResponseCode() != BillingResponseCode.OK) { done(false, words(r)); return; }
      if (l != null) for (Purchase p : l) if (want != null && p.getProducts().contains(want)) {
        if (paid(p)) done(true, p.getPurchaseToken());
        else done(false, "Google Play is waiting for your payment. Your plan starts by itself when it is through.");
        return;
      }
      done(false, AWAY);
    } });
  }
  private void done(boolean good, String v) {
    String id = buying;
    buying = null; want = null;
    if (id != null) { if (good) to.ok(id, v); else to.bad(id, v); }
  }

  // ---- Google Play ----
  private void ready(final String id, Runnable step) {
    if (play != null && play.isReady()) { step.run(); return; }
    final Runnable or = new Runnable() { public void run() { to.bad(id, AWAY); } };
    if (queue != null) { queue.add(step); queue.add(or); return; }
    queue = new ArrayList<Runnable>(Arrays.asList(step, or));
    if (play != null) play.endConnection();
    final BillingClient mine = play = BillingClient.newBuilder(to.act.getApplicationContext()).setListener(this)
        .enablePendingPurchases(PendingPurchasesParams.newBuilder().enableOneTimeProducts().build()).enableAutoServiceReconnection().build();
    mine.startConnection(new BillingClientStateListener() {
      public void onBillingSetupFinished(final BillingResult r) { go(r.getResponseCode() == BillingResponseCode.OK); }
      public void onBillingServiceDisconnected() { go(false); }
      void go(final boolean good) { to.main.post(new Runnable() { public void run() {
        List<Runnable> q = queue;
        if (q == null || mine != play) return;
        queue = null;
        for (int i = good ? 0 : 1; i < q.size(); i += 2) q.get(i).run();
      } }); }
    });
  }
  private void products(final String id, final Got<List<ProductDetails>> then) {
    List<QueryProductDetailsParams.Product> l = new ArrayList<QueryProductDetailsParams.Product>();
    for (String p : new String[]{PLUS, PRO}) l.add(QueryProductDetailsParams.Product.newBuilder().setProductId(p).setProductType(ProductType.SUBS).build());
    play.queryProductDetailsAsync(QueryProductDetailsParams.newBuilder().setProductList(l).build(), new ProductDetailsResponseListener() {
      public void onProductDetailsResponse(final BillingResult r, final QueryProductDetailsResult d) { to.main.post(new Runnable() { public void run() {
        if (r.getResponseCode() == BillingResponseCode.OK) then.got(d.getProductDetailsList()); else to.bad(id, words(r));
      } }); }
    });
  }
  private void purchases(final String id, final Got<List<Purchase>> then) {
    play.queryPurchasesAsync(QueryPurchasesParams.newBuilder().setProductType(ProductType.SUBS).build(), new PurchasesResponseListener() {
      public void onQueryPurchasesResponse(final BillingResult r, final List<Purchase> l) { to.main.post(new Runnable() { public void run() {
        if (r.getResponseCode() == BillingResponseCode.OK) then.got(l); else to.bad(id, words(r));
      } }); }
    });
  }

  static boolean paid(Purchase p) { return p.getPurchaseState() == Purchase.PurchaseState.PURCHASED; }
  static String owner(Purchase p) { AccountIdentifiers a = p.getAccountIdentifiers(); return a == null ? null : a.getObfuscatedAccountId(); }
  /** The plain yearly price, not a special offer: the page promises one price */
  static ProductDetails.SubscriptionOfferDetails yearly(ProductDetails d) {
    if (d.getSubscriptionOfferDetails() != null) for (ProductDetails.SubscriptionOfferDetails o : d.getSubscriptionOfferDetails()) {
      List<ProductDetails.PricingPhase> l = o.getPricingPhases().getPricingPhaseList();
      if (o.getOfferId() == null && l.size() == 1 && "P1Y".equals(l.get(0).getBillingPeriod())) return o;
    }
    return null;
  }
  static String price(ProductDetails.SubscriptionOfferDetails o) { return o.getPricingPhases().getPricingPhaseList().get(0).getFormattedPrice(); }
  static String words(BillingResult r) {
    switch (r.getResponseCode()) {
      case BillingResponseCode.USER_CANCELED: return "cancelled";
      case BillingResponseCode.BILLING_UNAVAILABLE: return "Google Play cannot sell on this phone. Check that you are signed in to the Play Store.";
      case BillingResponseCode.ITEM_ALREADY_OWNED: return "You already paid. Tap I already paid.";
      case BillingResponseCode.ITEM_UNAVAILABLE: return "This plan is not on sale here yet.";
      case BillingResponseCode.NETWORK_ERROR: return "No internet.";
      default: return AWAY;
    }
  }

  void close() { queue = null; if (play != null) play.endConnection(); play = null; }
}
