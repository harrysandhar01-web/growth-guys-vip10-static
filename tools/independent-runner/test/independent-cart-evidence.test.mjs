import test from "node:test";
import assert from "node:assert/strict";
import { assessVisibleCart, parseVisibleMoney } from "../lib/independent-cart-evidence.mjs";

test("VIP10 accepts only visible matching code, product, notice and 10% arithmetic", () => {
  const input = {profileId:"vip10",productName:"Example vial",cartText:"Example vial\nVIP10\nCoupon code applied successfully",subtotalMinor:9000,discountMinor:900,totalMinor:8100,successNotice:true,observedAt:"2026-10-18T05:00:00.000Z"};
  assert.equal(assessVisibleCart(input).accepted,true);
  assert.equal(assessVisibleCart({...input,profileId:"growth10"}).accepted,false);
  assert.equal(assessVisibleCart({...input,discountMinor:0}).accepted,false);
  assert.equal(assessVisibleCart({...input,totalMinor:8000}).accepted,false);
  assert.equal(assessVisibleCart({...input,successNotice:false}).accepted,false);
  assert.equal(assessVisibleCart({...input,cartText:"VIP10"}).accepted,false);
});
test("GROWTH10 does not accept VIP10 evidence", () => {
  const input={profileId:"growth10",productName:"Product",cartText:"Product GROWTH10 Coupon code applied successfully",subtotalMinor:7000,discountMinor:700,totalMinor:6300,successNotice:true,observedAt:"2026-10-18T05:00:00.000Z"};
  assert.equal(assessVisibleCart(input).accepted,true);
  assert.equal(assessVisibleCart({...input,cartText:"Product VIP10 Coupon code applied successfully"}).accepted,false);
});
test("money parser reads adjacent cart amounts",()=>{
  assert.equal(parseVisibleMoney("Subtotal\n$90.00\nDiscount\n-$9.00\nTotal\n$81.00","Subtotal"),9000);
  assert.equal(parseVisibleMoney("Subtotal\n$90.00\nDiscount\n-$9.00\nTotal\n$81.00","Discount"),-900);
  assert.equal(parseVisibleMoney("Total: $81.00","Total"),8100);
});

for (const [profileId, code] of [["vip10", "VIP10"], ["growth10", "GROWTH10"]]) {
  test(code + " valid cart result is never eligible for checkout publication", () => {
    const result = assessVisibleCart({profileId, productName:"Fixture item", cartText:"Fixture item\n"+code+"\nCoupon code applied successfully",subtotalMinor:10000,discountMinor:1000,totalMinor:9000,successNotice:true,observedAt:"2026-10-18T05:00:00.000Z"});
    assert.equal(result.accepted, true);
    assert.equal(result.observationType, "cart");
    assert.equal(result.checkoutVerified, false);
    assert.equal(result.checkoutPublicationEligible, false);
  });
}
