"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.LinkPageController = exports.LINK_PAGE_CSP = void 0;
const common_1 = require("@nestjs/common");
/**
 * GET /l — the HTTPS landing page that email links point to
 * (`${PUBLIC_URL}/l#<kind>/<value>`). The value lives in the fragment, so it
 * never reaches access logs or the Referer header. Nothing is consumed on
 * load: link scanners that prefetch URLs are harmless. The page tries
 * `volt://<kind>/<value>` once, and offers a fallback (copy code, reset form,
 * verify button) for people reading mail on another device.
 *
 * No inline script or style: the CSP allows only same-origin files.
 */
exports.LINK_PAGE_CSP = "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; " +
    "img-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>Volt</title>
<link rel="stylesheet" href="/l/app.css">
<script src="/l/app.js" defer></script>
</head>
<body>
<main>
<h1 id="title">Volt</h1>
<p id="msg">This link isn't valid.</p>
<div id="actions" hidden>
<a id="open" class="btn primary" href="#">Open in Volt</a>
<button id="copy" class="btn" type="button">Copy code</button>
</div>
<form id="reset" hidden>
<label>New password<input id="pw1" type="password" minlength="8" maxlength="256" autocomplete="new-password" placeholder="At least 8 characters" required></label>
<label>Confirm password<input id="pw2" type="password" minlength="8" maxlength="256" autocomplete="new-password" required></label>
<button class="btn primary" type="submit">Set password</button>
</form>
<button id="verify" class="btn primary" type="button" hidden>Verify email</button>
<p id="status" role="status"></p>
</main>
</body>
</html>
`;
const CSS = `:root{color-scheme:light dark;--bg:#fff;--fg:#111;--muted:#666;--border:#ddd;--err:#c0392b}
@media (prefers-color-scheme:dark){:root{--bg:#121212;--fg:#eee;--muted:#999;--border:#333;--err:#ff6b5b}}
body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.5 -apple-system,"Segoe UI",Helvetica,Arial,sans-serif}
main{max-width:420px;margin:12vh auto;padding:0 16px}
h1{font-size:20px;margin:0 0 8px}
p{color:var(--muted)}
.btn{display:inline-block;padding:8px 14px;border:1px solid var(--border);border-radius:6px;background:none;color:var(--fg);font:inherit;cursor:pointer;text-decoration:none;margin:4px 8px 4px 0}
.btn.primary{background:var(--fg);color:var(--bg);border-color:var(--fg)}
label{display:block;margin:12px 0;color:var(--muted)}
input{display:block;width:100%;box-sizing:border-box;margin-top:4px;padding:8px;border:1px solid var(--border);border-radius:6px;background:none;color:var(--fg);font:inherit}
#status.err{color:var(--err)}
`;
const JS = `(function(){
"use strict";
var KINDS={invite:/^[A-Za-z0-9_-]{32}$/,reset:/^[A-Za-z0-9_-]{43}$/,verify:/^[A-Za-z0-9_-]{43}$/};
var UU="[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
var h=location.hash||"";
var m=/^#(invite|reset|verify)\\/([A-Za-z0-9_-]+)$/.exec(h);
var im=new RegExp("^#item\\/("+UU+")\\/([rf])\\/("+UU+")$","i").exec(h);
var kind,value,url;
if(m&&KINDS[m[1]].test(m[2])){kind=m[1];value=m[2];url="volt://"+kind+"/"+value;}
else if(im){kind="item";value="item/"+im[1].toLowerCase()+"/"+im[2]+"/"+im[3].toLowerCase();url="volt://"+value;}
else return;
function $(id){return document.getElementById(id);}
function status(t,err){var s=$("status");s.textContent=t;s.className=err?"err":"";}
var titles={invite:"You've been invited to a Volt team",reset:"Choose a new password",verify:"Verify your email",item:"Open this item in Volt"};
var msgs={invite:"Open the invite in Volt, or copy the code and paste it under Teams.",reset:"Open Volt to set a new password, or set it here.",verify:"Open Volt to verify, or verify here.",item:"Open it in Volt. You need access to the workspace to see it."};
$("title").textContent=titles[kind];
$("msg").textContent=msgs[kind];
$("open").setAttribute("href",url);
$("actions").hidden=false;
var isItem=kind==="item";
if(isItem)$("copy").textContent="Copy link";
$("copy").addEventListener("click",function(){
  if(!navigator.clipboard){status("Copy isn't available in this browser.",true);return;}
  navigator.clipboard.writeText(isItem?url:value).then(function(){status(isItem?"Link copied.":"Code copied.");},function(){status(isItem?"Couldn't copy the link.":"Couldn't copy the code.",true);});
});
function post(path,body){
  return fetch(path,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),credentials:"omit",referrerPolicy:"no-referrer"});
}
function failText(r){return r.status===429?"Please wait a moment before trying again.":(kind==="reset"?"This reset link is invalid or has expired.":"This verification link is invalid or has expired.");}
if(kind==="reset"){
  var f=$("reset");f.hidden=false;
  f.addEventListener("submit",function(e){
    e.preventDefault();
    var a=$("pw1").value,b=$("pw2").value;
    if(a.length<8){status("At least 8 characters.",true);return;}
    if(a!==b){status("Passwords don't match.",true);return;}
    post("/api/auth/reset-password",{token:value,password:a}).then(function(r){
      if(r.ok){f.hidden=true;status("Password updated. Sign in to Volt with your new password.");}
      else status(failText(r),true);
    },function(){status("Couldn't reach the server. Try again.",true);});
  });
}
if(kind==="verify"){
  var v=$("verify");v.hidden=false;
  v.addEventListener("click",function(){
    v.disabled=true;
    post("/api/auth/verify-email",{token:value}).then(function(r){
      if(r.ok){v.hidden=true;status("Email verified.");}
      else{v.disabled=false;status(failText(r),true);}
    },function(){v.disabled=false;status("Couldn't reach the server. Try again.",true);});
  });
}
// Try the app once. Nothing is consumed by opening this page.
location.href=url;
})();
`;
let LinkPageController = class LinkPageController {
    page() {
        return HTML;
    }
    script() {
        return JS;
    }
    style() {
        return CSS;
    }
};
exports.LinkPageController = LinkPageController;
__decorate([
    (0, common_1.Get)(),
    (0, common_1.Header)('Content-Type', 'text/html; charset=utf-8'),
    (0, common_1.Header)('Content-Security-Policy', exports.LINK_PAGE_CSP),
    (0, common_1.Header)('Referrer-Policy', 'no-referrer'),
    (0, common_1.Header)('Cache-Control', 'public, max-age=300'),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", String)
], LinkPageController.prototype, "page", null);
__decorate([
    (0, common_1.Get)('app.js'),
    (0, common_1.Header)('Content-Type', 'text/javascript; charset=utf-8'),
    (0, common_1.Header)('Content-Security-Policy', exports.LINK_PAGE_CSP),
    (0, common_1.Header)('Cache-Control', 'public, max-age=300'),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", String)
], LinkPageController.prototype, "script", null);
__decorate([
    (0, common_1.Get)('app.css'),
    (0, common_1.Header)('Content-Type', 'text/css; charset=utf-8'),
    (0, common_1.Header)('Content-Security-Policy', exports.LINK_PAGE_CSP),
    (0, common_1.Header)('Cache-Control', 'public, max-age=300'),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", String)
], LinkPageController.prototype, "style", null);
exports.LinkPageController = LinkPageController = __decorate([
    (0, common_1.Controller)('l')
], LinkPageController);
//# sourceMappingURL=link-page.controller.js.map