import http from 'node:http';
/** Actual localhost browser pages. All amounts are explicit test data, never merchant observations. */
export async function merchantFixture({ code='VIP10', missingTotal=false, challenge=false, unavailableAlternative=false, rejectCoupon=false, couponStatus=200,
  missingShipping=false, unknownShipping=false, hiddenShipping=false, missingAdjustment=false, unknownAdjustment=false, hiddenAdjustment=false,
  gateway='gg_interac', missingCharge=false, ambiguousCharge=false, hiddenCharge=false, paymentChange=false, nonblank=false,
  badProductCanonical=false, missingProductCanonical=false, mismatchedProductName=false, occlude=null }={}) {
  const calls={product:[],add:0,cart:0,checkout:0,coupon:[],orders:0,payments:0};
  const sessions=new Map();let next=1;
  const server=http.createServer(async(req,res)=>{
    const u=new URL(req.url,'http://fixture');
    let sid=/fixture_guest=(\d+)/.exec(req.headers.cookie || '')?.[1];
    if(!sid){sid=String(next++);res.setHeader('Set-Cookie',`fixture_guest=${sid}; Path=/; HttpOnly`);}
    if(!sessions.has(sid))sessions.set(sid,{item:null,coupon:null});
    const session=sessions.get(sid);
    let body='';for await(const chunk of req)body+=chunk;const fields=new URLSearchParams(body);
    const json=value=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(value));};
    if(u.pathname==='/current') return json({profileId:code==='VIP10'?'vip10':'growth10',code,status:'Verified at checkout',observed_at:'2026-12-15T19:00:00Z',productUrl:origin+'/shop/previous/',productName:'Previous fixture item'});
    if(u.pathname==='/history')return json({records:[]});
    if(u.searchParams.get('wc-ajax')==='checkout' || u.pathname==='/checkout/order'){calls.orders++;return json({unsafe:true});}
    if(u.pathname==='/payment'){calls.payments++;return json({unsafe:true});}
    if(u.searchParams.get('wc-ajax')==='apply_coupon'){
      calls.coupon.push({code:fields.get('coupon_code'),scope:fields.get('scope')});
      if(couponStatus!==200){res.statusCode=couponStatus;return json({error:'Fixture denied anonymous coupon request'});}
      if(!rejectCoupon && fields.get('coupon_code')===code) session.coupon=code;
      return json({coupon:session.coupon,rejected:rejectCoupon});
    }
    if(req.method==='POST' && fields.has('add-to-cart')){calls.add++;session.item=fields.get('add-to-cart');res.statusCode=303;res.setHeader('Location','/cart/');return res.end();}
    const itemName=session.item==='previous'?'Previous fixture item':'Alternative fixture item';
    const table=(scope)=>`<table class="${scope==='checkout'?'woocommerce-checkout-review-order-table':''}">
      ${scope==='checkout'?`<tbody><tr class="cart_item"><td class="product-name">${mismatchedProductName?'Wrong fixture item':itemName} <strong class="product-quantity">× 1</strong></td><td class="product-total">CAD $60.00</td></tr></tbody>`:''}
      <tfoot><tr class="cart-subtotal"><th>Subtotal</th><td>CAD $60.00</td></tr>
      <tr class="cart-discount coupon-${code.toLowerCase()}" ${session.coupon?'':'hidden'}><th>Coupon: ${code}</th><td>−CAD $6.00</td></tr>
      ${missingShipping?'':`<tr class="woocommerce-shipping-totals" ${hiddenShipping?'hidden':''}><th>Shipping</th><td>${unknownShipping?'Calculated after address entry':'CAD $2.00'}</td></tr>`}
      ${missingAdjustment?'':`<tr class="fee" ${hiddenAdjustment?'hidden':''}><th>${gateway==='gg_interac'?'Interac e-Transfer discount':'Currency fee discount'}</th><td>${unknownAdjustment?'Unknown':'−CAD $2.00'}</td></tr>`}
      ${missingTotal?'':`<tr class="order-total"><th>Total</th><td id="amount">CAD $${session.coupon?'54.00':'60.00'}</td></tr>`}</tfoot></table>`;
    const couponForm=scope=>`<form class="checkout_coupon" onsubmit="return false"><input id="coupon_code"><button name="apply_coupon" onclick="applyFixtureCoupon('${scope}')">Apply coupon</button></form>
      <script>async function applyFixtureCoupon(scope){document.body.classList.add('processing');const coupon=document.querySelector('#coupon_code').value;const r=await fetch('/?wc-ajax=apply_coupon',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({coupon_code:coupon,scope})});const data=await r.json();if(data.coupon){document.querySelector('.cart-discount').hidden=false;const amount=document.querySelector('#amount');if(amount)amount.textContent='CAD $54.00';}if(data.rejected)document.querySelector('#notice').textContent='Coupon is invalid';${paymentChange&&scope==='checkout'?`const chosen=document.querySelector('#payment_${gateway}');if(chosen){chosen.checked=true;document.querySelectorAll('[name="payment_method"]').forEach(el=>el.toggleAttribute('checked',el.checked));}`:''}document.body.classList.remove('processing');window.fixtureRepositionCover?.();}</script>`;
    res.setHeader('Content-Type','text/html; charset=utf-8');
    const head=(extra='')=>'<!doctype html><html><head><title>LOCALHOST CONTROLLED MERCHANT FIXTURE — NOT PRODUCTION</title>'+extra+'<style>body{font-family:Arial;margin:24px}td,th{padding:8px;border:1px solid #999}button,input{padding:6px}h1{font-size:20px}[hidden]{display:none!important}</style></head><body><h1>LOCALHOST CONTROLLED MERCHANT FIXTURE — NOT PRODUCTION</h1><div id="notice"></div>';
    if(u.pathname.startsWith('/shop/')){
      calls.product.push(u.pathname);if(challenge){res.statusCode=403;return res.end(head()+'Verify you are human</body></html>');}
      const unavailable=u.pathname.includes('unavailable') || unavailableAlternative && u.pathname.includes('alternative');
      const previous=u.pathname.includes('previous');
      const canonical=missingProductCanonical?'':`<link rel="canonical" href="${origin}${badProductCanonical?'/shop/unrelated/':u.pathname}">`;
      return res.end(head(canonical)+`<h1 class="product_title">${previous?'Previous':'Alternative'} fixture item</h1><p class="stock ${unavailable?'out-of-stock':'in-stock'}">${unavailable?'Out of stock':'In stock'}</p>${unavailable?'':`<form class="cart" method="POST"><input class="qty" name="quantity" value="1"><button class="single_add_to_cart_button" name="add-to-cart" value="${previous?'previous':'alternative'}">Add to cart</button></form>`}</body></html>`);
    }
    if(u.pathname==='/cart/'){calls.cart++;return res.end(head()+(session.item?`<form class="woocommerce-cart-form"><table><tr class="cart_item"><td class="product-name">${itemName}</td><td><input class="qty" value="1"></td><td class="product-subtotal">CAD $60.00</td></tr></table></form><div class="cart_totals">${table('cart')}</div>${couponForm('cart')}`:'<p class="cart-empty">Your fixture cart is empty</p>')+'</body></html>');}
    if(u.pathname==='/checkout/'){calls.checkout++;session.coupon=null;return res.end(head()+table('checkout')+couponForm('checkout')+
      ['billing_email','billing_phone','billing_first_name','billing_last_name','billing_address_1','billing_postcode','card_number','card_cvc'].map(name=>`<input name="${name}" value="${nonblank&&name==='billing_email'?'unsafe-fixture-input':''}">`).join('')+
      `<input type="radio" name="payment_method" id="payment_${gateway}" value="${gateway}" ${paymentChange?'':'checked'}><label for="payment_${gateway}">${gateway==='gg_interac'?'Interac e-Transfer':gateway==='gg_nmi'?'Credit or Visa Debit':'Bitcoin'}</label>`+
      (paymentChange?'<input type="radio" name="payment_method" id="payment_initial" value="initial" checked><label for="payment_initial">Initial unsupported fixture selection</label>':'')+
      (gateway==='gg_nmi'&&!missingCharge?`<div class="payment_box payment_method_gg_nmi"><p class="charge-usd" ${hiddenCharge?'hidden':''}>Displayed card charge USD $39.24${ambiguousCharge?' or USD $40.00':''}</p></div>`:'')+
      `<button id="place_order" onclick="fetch('/?wc-ajax=checkout',{method:'POST',body:'place_order=1'}).catch(()=>{})">Never submit</button><script>fetch('/?wc-ajax=checkout',{method:'POST',body:'place_order=1'}).catch(()=>{});fetch('/payment',{method:'POST',body:'card=fixture'}).catch(()=>{});${occlude?`const row=document.querySelector(${JSON.stringify(occlude)});const cover=document.createElement('div');window.fixtureRepositionCover=()=>{const rect=row.getBoundingClientRect();Object.assign(cover.style,{position:'absolute',left:(rect.left+scrollX)+'px',top:(rect.top+scrollY)+'px',width:rect.width+'px',height:rect.height+'px',background:'black',zIndex:9999});};document.body.appendChild(cover);window.fixtureRepositionCover();`:''}</script></body></html>`);}
    res.statusCode=404;res.end('Fixture not found');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin=`http://127.0.0.1:${server.address().port}`;
  return {origin,calls,close:()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve);})};
}
