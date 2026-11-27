"""Builds the LadrHex app (app/index.html): one UI (classic), PulseChain default + Ethereum switch.
app.js (all logic + transaction pipeline) is inlined byte-for-byte unchanged in every build."""
import hashlib, base64, re, os
ROOT = os.path.dirname(os.path.abspath(__file__))
d = ROOT + os.sep
PREVIEW = os.environ.get('PREVIEW') == '1'   # PREVIEW=1 builds into app-preview/ + dist-preview/ (ribbon + noindex); never touches app/ or dist/
out = os.path.join(ROOT, 'app-preview' if PREVIEW else 'app') + os.sep
import shutil
shutil.rmtree(out + 'designs', ignore_errors=True)   # the old layouts are gone
os.makedirs(out, exist_ok=True)
rd = lambda p: open(d + p).read()
js, css, tpl = rd('app.js'), rd('style.css'), rd('template.html')
brand = rd('brand.css')
BID = hashlib.sha256(''.join(rd(f) for f in ['app.js','style.css','template.html','brand.css','logo.svg','classic.html','classic.css','classic-ui.js','features.js','hub.js']).encode()).hexdigest()[:16]
assert js.count('const MAINT = false;') == 1
if os.environ.get('MAINT') == '1': js = js.replace('const MAINT = false;', 'const MAINT = true;')   # emergency switch: MAINT=1 python3 build.py
assert js.count("'__BUILD__'") == 1; js = js.replace("'__BUILD__'", "'%s'" % BID)   # build id: compared with /version.json by every open page
qr = rd('tip-qr.svg')   # precomputed by make_tip_qr.py (EIP-55 checked, decode-verified); inline SVG, no external refs
assert qr.startswith('<svg') and not re.search(r'(href|src|url\()', qr)
H = lambda s: "'sha256-%s'" % base64.b64encode(hashlib.sha256(s.encode()).digest()).decode()
def finish(t, css_, scripts, path):
    t = t.replace("'__SCRIPT_HASH__'", ' '.join(H(s) for s in scripts.values())).replace('__CSS__', css_)
    for k, s in scripts.items(): t = t.replace('<script>%s</script>' % k, '<script>' + s + '</script>', 1)
    assert '__' + 'JS__' not in t; open(path, 'w').write(t); print('built', path, len(t), 'bytes; app.js sha256', hashlib.sha256(js.encode()).hexdigest()[:16])
# template.html = the shared <head> (strict CSP); classic.html = the body; classic.css + classic-ui.js + features.js = UI only.
logo = rd('logo.svg'); assert logo.startswith('<svg class="logo"')
ids = re.findall(r'id="([\w-]+)"', logo); logo2 = logo
for i in ids: logo2 = logo2.replace('id="%s"' % i, 'id="%sF"' % i).replace('#%s)' % i, '#%sF)' % i).replace('"#%s"' % i, '"#%sF"' % i)
RIB = '<div class="lfRibbon" role="note">PREVIEW · v32 HEX hub · Not the live site.</div>'
cl = rd('classic.html').replace('{{PREVIEW}}', RIB if PREVIEW else ''); assert cl.count('{{LOGO}}') == 2
cl = cl.replace('{{LOGO}}', logo, 1).replace('{{LOGO}}', logo2, 1).replace('__TIPQR__', qr)
assert cl.count('0x4fFE5E4B30D8d566D445f793C9E8a3a21789dC07') == 2 and not re.search(r'\{\{\w+\}\}', cl)
chead = tpl[:tpl.index('<body>')]; chead = chead.replace(re.search(r'<title>.*?</title>', chead).group(0), '<title>LadrHex – HEX ladders on PulseChain and Ethereum</title>')
assert not re.search(r'(https?:)?//[\w.-]+\.\w+/', rd('classic.css')) and 'url(' not in rd('classic.css')   # no external assets
finish(chead + cl, css + '\n' + brand + '\n' + rd('classic.css'), {'__JS__': js, '__CLUI__': rd('classic-ui.js') + '\n' + rd('features.js') + '\n' + rd('hub.js')}, out + 'index.html')
# ---- deploy folder: dist/ = the app + version.json + _headers (HTTP security headers incl. the CSP with every page's script hashes) ----
import shutil
dist = os.path.join(ROOT, 'dist-preview' if PREVIEW else 'dist') + os.sep
shutil.rmtree(dist, ignore_errors=True); os.makedirs(dist)
pages = ['index.html']
hs, rest = [], set()
for pg in pages:
    shutil.copy(out + pg, dist + pg); m = re.search(r'<meta http-equiv="Content-Security-Policy" content="([^"]+)"', open(out + pg).read()).group(1)
    for h in re.findall(r"'(sha256-[^']+)'", m):
        if h not in hs: hs.append(h)
    rest.add(re.sub(r"script-src [^;]*;", "script-src @;", m))
assert len(rest) == 1, rest
csp = rest.pop().replace('script-src @;', 'script-src ' + ' '.join("'%s'" % h for h in hs) + ';') + "; frame-ancestors 'none'"
open(dist + 'version.json', 'w').write('{"build":"%s"}\n' % BID)
EXTRA = '\n  X-Robots-Tag: noindex, nofollow' if PREVIEW else ''   # previews must not be indexed
open(dist + '_headers', 'w').write("""/*
  Content-Security-Policy: %s
  X-Frame-Options: DENY
  X-Content-Type-Options: nosniff%s
  Referrer-Policy: no-referrer
  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), hid=(), midi=(), magnetometer=(), gyroscope=(), accelerometer=(), display-capture=(), browsing-topics=()
  Strict-Transport-Security: max-age=31536000; includeSubDomains
  Cross-Origin-Opener-Policy: same-origin
  Cross-Origin-Resource-Policy: same-origin
/
  Cache-Control: no-cache, must-revalidate
/index.html
  Cache-Control: no-cache, must-revalidate
/version.json
  Cache-Control: no-store
""" % (csp, EXTRA))
print('dist/ written:', len(hs), 'script hashes in _headers CSP')
