"""Precomputes the tip-address QR as inline SVG (tip-qr.svg) at build time: no runtime QR code, no CDN, no network.
Needs segno and pycryptodome; opencv is only used for the decode self-check."""
import os, segno, re
from Crypto.Hash import keccak
TIP = '0x4fFE5E4B30D8d566D445f793C9E8a3a21789dC07'
def eip55(a):
    a = a[2:].lower(); k = keccak.new(digest_bits=256); k.update(a.encode()); h = k.hexdigest()
    return '0x' + ''.join(c.upper() if int(h[i], 16) >= 8 else c for i, c in enumerate(a))
assert eip55(TIP) == TIP, 'tip address EIP-55 checksum mismatch'
q = segno.make(TIP, error='m', micro=False)   # plain address payload: works in MetaMask / any EVM wallet; network is chosen in the wallet (PulseChain 369)
import io; b = io.BytesIO(); q.save(b, kind='svg', xmldecl=False, svgns=False, nl=False, scale=4, border=2, dark='#000', light='#fff', svgclass='tipqr', lineclass=None, title='QR code of the LadrHex tip address')
svg = b.getvalue().decode()
svg = svg.replace('<svg ', '<svg viewBox="0 0 132 132" role="img" aria-label="QR code: ' + TIP + '" ', 1)
assert not re.search(r'(href|src|url\()', svg), 'svg must not reference anything external'
open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'tip-qr.svg'), 'w').write(svg)
# self-check: render to PNG and decode it back
q.save('/tmp/tipqr.png', scale=8, border=4)
import cv2; v, _, _ = cv2.QRCodeDetector().detectAndDecode(cv2.imread('/tmp/tipqr.png'))
assert v == TIP, ('QR decode mismatch', v); print('tip-qr.svg ok', len(svg), 'bytes; decodes to', v)
