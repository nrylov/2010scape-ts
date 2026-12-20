/** Login/lobby panel parity vs the reference client captures. usage: bun tests/login-panels.ts   (needs local/ref/01b-login-filled.png, 02-lobby.png from tests/ref-shot.ts ref)
 *  Captures ours into local/ours/lp-*.png and reports mean abs diff over frame-border strips and field boxes (the 3D/2D backdrops differ, so interiors are alpha-blended and excluded). */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
import { spawnSync } from 'node:child_process';
const url = process.env.OURS_URL ?? 'http://127.0.0.1:59331/?debug';
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await b.newPage({ viewport: { width: 1024, height: 768 } });
const errors: string[] = []; p.on('pageerror', e => errors.push(String(e)));
await p.goto(url); await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready'); await p.waitForTimeout(1500);
await p.mouse.click(512, 438); await p.keyboard.type('refqa451'); await p.keyboard.press('Tab'); await p.keyboard.type('secret12'); await p.waitForTimeout(300);
await p.screenshot({ path: 'local/ours/lp-login.png' });
await p.mouse.click(512, 533);
await p.waitForFunction(() => (window as any).__login.session.state === 7, null, { timeout: 20000 }); await p.waitForTimeout(3000);
await p.screenshot({ path: 'local/ours/lp-lobby.png' });
await b.close();
const py = `
from PIL import Image, ImageChops
import numpy as np
def load(f): return np.asarray(Image.open(f).convert('RGB')).astype(int)
def ring(a,box,t):
    x0,y0,x1,y1=box; m=np.zeros(a.shape[:2],bool); m[y0:y1,x0:x1]=True; m[y0+t:y1-t,x0+t:x1-t]=False; return m
def box(a,b):
    m=np.zeros(a.shape[:2],bool); m[b[1]:b[3],b[0]:b[2]]=True; return m
def rep(name,r,o,masks):
    for k,m in masks.items(): print(name,k,'mean|d|=%.2f'%np.abs(r-o)[m].mean(),'px>40: %d/%d'%((np.abs(r-o).max(axis=2)>40)[m].sum(),m.sum()))
r=load('local/ref/01b-login-filled.png'); o=load('local/ours/lp-login.png')
rep('login',r,o,{'newuser-frame':ring(r,(379,269,645,356),16),'login-frame':ring(r,(379,359,645,585),16),'fields':box(r,(404,427,623,454))|box(r,(404,480,623,507))})
Image.fromarray(np.hstack([r[262:592,372:652],o[262:592,372:652]]).astype('uint8')).resize((1120,660),Image.NEAREST).save('local/diff/lp-login.png')
`;
const r = spawnSync('python3', ['-c', py], { encoding: 'utf8' }); console.log(r.stdout.trim(), r.stderr.trim()); console.log('errors', errors);
