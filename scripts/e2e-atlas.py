"""Chromium E2E. Only the auth SDK is stubbed; Graph requests use a route-level model.
No real account, OneDrive or user browser is contacted. Production boot is also tested.
"""
import json, os, re, subprocess, tempfile, time, socket, shutil, urllib.parse
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
ROOT=Path(__file__).resolve().parents[1]
CLIENT='00000000-0000-4000-8000-000000000001'
RELEASES=json.loads((ROOT/'release-notes.json').read_text(encoding='utf-8'))
class GraphModel:
    def __init__(self):
        self.items={}; self.n=0; self.writes=[]; self.reads=[]; self.fail=False; self.hold_root=False; self.held_root=None
    def add(self,parent,name,body=None):
        self.n+=1; i=f'item{self.n}'; self.items[i]={'id':i,'name':name,'parentReference':{'id':parent},'eTag':f'"tag{self.n}"','body':body}; return i
    def find(self,parent,name):
        return next((i for i,x in self.items.items() if x['parentReference']['id']==parent and x['name']==name),None)
    def meta(self,i):
        x=self.items[i]; result={k:v for k,v in x.items() if k!='body'}
        if x['body'] is None: result['folder']={}
        else: result.update({'size':len(x['body']),'@microsoft.graph.downloadUrl':f'https://atlas-test.1drv.com/download/{i}'})
        return result
    def route(self,route):
        req=route.request; url=urllib.parse.urlparse(req.url); path=urllib.parse.unquote(url.path); method=req.method; hdr=req.all_headers()
        def reply(status=200,obj=None,body=None):
            headers={'access-control-allow-origin':'*','access-control-allow-methods':'GET, PUT, POST, PATCH, DELETE, OPTIONS','access-control-allow-headers':'authorization, content-type, if-match, content-range, cache-control, pragma','cache-control':'no-store'}
            if body is not None: route.fulfill(status=status,headers=headers,body=body,content_type='application/octet-stream')
            elif obj is not None: route.fulfill(status=status,headers=headers,json=obj)
            else: route.fulfill(status=status,headers=headers,body='')
        def fail(status,code): reply(status,{'error':{'code':code}})
        if method=='OPTIONS': return reply(204)
        if method=='GET' and url.hostname=='graph.microsoft.com':self.reads.append(path)
        if url.hostname=='atlas-test.1drv.com':
            assert 'authorization' not in hdr
            action,i=path.strip('/').split('/')
            if i not in self.items:return fail(404,'itemNotFound')
            if action=='download' and method=='GET': return reply(body=self.items[i]['body'])
            if action=='upload' and method=='PUT':
                if self.fail:return fail(403,'accessDenied')
                self.n+=1; self.items[i]['body']=req.post_data_buffer;self.items[i]['eTag']=f'"tag{self.n}"';self.writes.append(i);return reply(200,self.meta(i))
            raise AssertionError(path)
        assert url.hostname=='graph.microsoft.com' and hdr.get('authorization','').startswith('Bearer mock-account-')
        account=hdr['authorization'].split(' ')[1]
        if path=='/v1.0/me/drive/special/approot':
            if self.hold_root:
                self.held_root=route;return
            root=self.find('root',account) or self.add('root',account);return reply(200,self.meta(root))
        base='/v1.0/me/drive/items/';assert path.startswith(base); suffix=path[len(base):]
        if ':/' in suffix:
            parent,name=suffix.split(':/',1);assert parent in self.items
            if name.endswith(':/content'):
                name=name[:-len(':/content')];assert method=='PUT';assert urllib.parse.parse_qs(url.query).get('@microsoft.graph.conflictBehavior')==['fail']
                if self.fail:return fail(403,'accessDenied')
                if self.find(parent,name):return fail(409,'nameAlreadyExists')
                i=self.add(parent,name,req.post_data_buffer);self.writes.append(i);return reply(201,self.meta(i))
            raise AssertionError('Named-path metadata GET must not be used: '+path)
        if suffix.endswith('/children'):
            parent=suffix[:-len('/children')]
            if parent not in self.items:return fail(404,'itemNotFound')
            if method=='GET':return reply(200,{'value':[self.meta(i) for i,x in self.items.items() if x['parentReference']['id']==parent]})
            assert method=='POST';body=json.loads(req.post_data);assert body['@microsoft.graph.conflictBehavior']=='fail';name=body['name']
            if self.find(parent,name):return fail(409,'nameAlreadyExists')
            return reply(201,self.meta(self.add(parent,name)))
        if suffix.endswith('/createUploadSession'):
            i=suffix[:-len('/createUploadSession')]
            if hdr.get('if-match')!=self.items[i]['eTag']:return fail(412,'preconditionFailed')
            return reply(200,{'uploadUrl':f'https://atlas-test.1drv.com/upload/{i}'})
        i=suffix
        if i not in self.items:return fail(404,'itemNotFound')
        if method=='GET':return reply(200,self.meta(i))
        if method=='PATCH':
            if hdr.get('if-match')!=self.items[i]['eTag']:return fail(412,'preconditionFailed')
            self.n+=1
            self.items[i].update(name=json.loads(req.post_data)['name'],eTag=f'"tag{self.n}"')
            self.writes.append(i)
            return reply(200,self.meta(i))
        if method=='DELETE':
            if hdr.get('if-match')!=self.items[i]['eTag']:return fail(412,'preconditionFailed')
            del self.items[i];return reply(204)
        raise AssertionError(path)
    def file(self,folder,name,account='mock-account-a'):
        root=self.find('root',account); parent=self.find(root,folder)
        marker=json.loads(self.items[self.find(parent,'atlas-root.json')]['body'])['marker']
        key=self.items[marker]['name'][11:]
        return self.items[self.find(parent,key+'-'+name)]['body']

def action(page,name): page.locator(f'[data-action="{name}"]:visible').first.click()
def connection_state(page,state):
    try:
        expect(page.locator('main')).to_have_attribute('data-busy','false',timeout=15000)
        expect(page.locator('main')).to_have_attribute('data-connection',state,timeout=15000)
    except AssertionError:
        print('E2E connection status:',page.locator('main').get_attribute('data-connection'),flush=True)
        print('E2E notification:',page.locator('#toast').all_text_contents(),flush=True)
        raise
def connected(page): connection_state(page,'接続済み')
def settings(page):
    page.evaluate('window.scrollTo(0,0)')
    page.locator('#settings-button').click()
    expect(page.locator('main h1')).to_have_text('設定')
    card=page.locator('.connection-settings')
    expect(card.locator('#client-form')).to_be_hidden()
    card.locator('summary').click()
    expect(card.locator('#username')).to_be_visible()
    assert card.evaluate('''el=>{
        const input=el.querySelector('#username').getBoundingClientRect()
        const save=el.querySelector('#client-form button').getBoundingClientRect()
        return save.left>=input.right && Math.abs(save.bottom-input.bottom)<2 && el.scrollWidth<=el.clientWidth
    }''')
def nav(page,k):
    if page.evaluate('innerWidth>640'):page.evaluate('window.scrollTo(0,0)')
    page.locator(f'#nav [data-k="{k}"]:visible, #mobile-nav [data-k="{k}"]:visible').click()
    expect(page.locator('main h1')).to_be_visible()
def check_nav_style(page,mobile=False):
    selector='#mobile-nav' if mobile else '#nav'
    nav_el=page.locator(selector)
    expect(nav_el).to_be_visible()
    expect(page.locator('#nav' if mobile else '#mobile-nav')).not_to_be_visible()
    styles=nav_el.locator('.nav-link').evaluate_all("""els => els.map(el => {
        const s=getComputedStyle(el), icon=getComputedStyle(el.querySelector('.nav-icon'));
        return {active:el.classList.contains('active'), appearance:s.appearance,
          top:s.borderTopWidth,bottom:s.borderBottomWidth,left:s.borderLeftWidth,right:s.borderRightWidth,
          weight:s.fontWeight,background:s.backgroundColor,borderColor:s.borderBottomColor,color:s.color,
          label:getComputedStyle(el.querySelector('.nav-label')).display,
          iconBackground:icon.backgroundColor, labelText:el.getAttribute('aria-label')};
    })""")
    assert len(styles)==5 and sum(x['active'] for x in styles)==1,styles
    for x in styles:
        assert x['appearance']=='none' and x['left']==x['right']=='0px' and x['weight']=='600',x
        assert x['background']=='rgba(0, 0, 0, 0)' and x['labelText'],x
        if mobile:
            assert x['top']==x['bottom']=='0px' and x['label']=='none',x
            assert (x['iconBackground']!='rgba(0, 0, 0, 0)')==x['active'],x
        else:
            assert (x['top'],x['bottom'])==('0px','2px') and x['label']!='none',x
            if x['active']:assert x['borderColor']==x['color'],x

def wait_geometry(locator, predicate, description, timeout=5):
    # Poll geometry through Playwright, without evaluating JavaScript strings
    # in the page. Keep the production CSP and the original assertion bounds.
    deadline=time.monotonic()+timeout
    while True:
        bounds=locator.bounding_box(timeout=1000)
        if bounds is not None and predicate(bounds):return
        if time.monotonic()>=deadline:
            raise AssertionError(f'{description}: last bounding box={bounds}')
        time.sleep(.05)

def check_mobile_ui(page):
    page.set_viewport_size({'width':390,'height':480})
    nav(page,'home');check_nav_style(page,True)
    expect(page.locator('.desktop-quick')).to_have_count(0)
    expect(page.locator('.desktop-footer, #version-button')).to_have_count(0)
    expect(page.locator('.page-head p')).to_have_count(0)
    toggle=page.locator('#quick-toggle');menu=page.locator('#quick-menu')
    expect(toggle).to_be_visible();expect(menu).not_to_be_visible()
    def expanded(value):expect(toggle).to_have_attribute('aria-expanded','true' if value else 'false')
    toggle.click();expanded(True);expect(menu.locator('.quick-choice')).to_have_count(4)
    # A single opaque button per choice; no disconnected label/icon cards or FAB halo.
    expect(menu).to_have_css('opacity','1')
    assert toggle.evaluate("e=>{const s=getComputedStyle(e);return s.boxShadow==='none'&&s.opacity==='1'&&s.backgroundColor!=='rgba(0, 0, 0, 0)'}")
    choices=menu.locator('.quick-choice').evaluate_all("""els=>els.map(e=>{const s=getComputedStyle(e),a=e.children[0],b=e.children[1],r=e.getBoundingClientRect();return {width:r.width,background:s.backgroundColor,parts:[a,b].map(x=>{const c=getComputedStyle(x);return [c.backgroundColor,c.boxShadow,c.borderTopWidth]}),iconLeft:b.getBoundingClientRect().right<a.getBoundingClientRect().left}})""")
    assert len({x['width'] for x in choices})==1 and all(x['background']!='rgba(0, 0, 0, 0)' and x['iconLeft'] and all(part==['rgba(0, 0, 0, 0)','none','0px'] for part in x['parts']) for x in choices),choices
    page.keyboard.press('Escape');expanded(False);expect(menu).not_to_be_visible()
    toggle.click();expanded(True);page.locator('main h1').click();expanded(False)
    # All four entries open the existing registration/authorization flow.
    for kind in ['docs','history','assets','instructions']:
        toggle.click();menu.locator(f'[data-k="{kind}"]').click();expect(page.locator('#modal')).to_be_visible();expanded(False)
        if kind=='assets':
            expect(page.locator('#editor')).to_be_visible()
            expect(page.locator('#editor button[type=submit]')).to_be_in_viewport()
            assert page.locator('#editor .modal-fields').evaluate('e=>e.scrollHeight>e.clientHeight')
            before=page.locator('#editor button[type=submit]').bounding_box()['y']
            page.locator('#editor .modal-fields').evaluate('e=>e.scrollTop=e.scrollHeight')
            assert abs(page.locator('#editor button[type=submit]').bounding_box()['y']-before)<=1
        action(page,'close')
    page.locator('main h1').click()
    page.set_viewport_size({'width':390,'height':320})
    assert page.evaluate('document.documentElement.scrollHeight-innerHeight')>80
    page.evaluate('window.scrollTo(0,document.documentElement.scrollHeight)')
    expect(page.locator('.header')).to_have_attribute('data-hidden','true')
    wait_geometry(page.locator('.header'),lambda b:b['y']+b['height']<=1,'header fully hidden')
    expect(page.locator('#mobile-nav')).to_be_in_viewport();expect(toggle).to_be_in_viewport()
    page.evaluate('window.scrollBy(0,-40)');expect(page.locator('.header')).to_have_attribute('data-hidden','false')
    wait_geometry(page.locator('.header'),lambda b:b['y']>=-1,'header fully visible')
    expect(page.locator('.header')).to_have_attribute('data-hidden','true',timeout=4000)
    page.set_viewport_size({'width':390,'height':480})
    nav(page,'assets');expect(page.locator('#quick-toggle')).to_have_count(0)
    settings(page);page.locator('.settings-version button').click();expect(page.locator('#modal')).to_contain_text('アップデート履歴');page.mouse.click(2,2);expect(page.locator('#modal')).to_be_hidden()
    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
    page.set_viewport_size({'width':1280,'height':720});nav(page,'home');check_nav_style(page);expect(page.locator('#quick-toggle')).to_be_visible();expect(page.locator('.desktop-quick')).to_have_count(0);page.locator('#quick-toggle').click();expect(page.locator('#quick-menu')).to_be_visible();page.locator('#quick-menu [data-k=assets]').click();expect(page.locator('#editor')).to_be_visible();action(page,'close')

def submit(page,selector='#editor'): page.locator(f'{selector} button[type=submit]').click()
def saved(page):
    expect(page.locator('#toast')).to_contain_text('保存しました',timeout=15000)
    expect(page.locator('#modal')).not_to_be_visible(timeout=15000)
    expect(page.locator('main')).to_have_attribute('data-busy','false',timeout=15000)
def failed_save(page):
    # A queued write is not a failed write. Keep the failure injection active
    # until the request, commit, and UI failure handling have finished.
    expect(page.locator('#toast')).to_contain_text('未保存：',timeout=15000)
    expect(page.locator('#modal')).not_to_be_visible(timeout=15000)
    connected(page)
    expect(page.locator('#pending-status')).to_be_visible()
    assert page.locator('#pending-status').evaluate('el=>el.scrollWidth<=el.clientWidth')
    expect(page.locator('[data-action="retry-save"]')).to_be_enabled()

def synthetic_pdf():
    # Minimal valid single-page PDF, generated for tests; no personal files.
    chunks=[b'<< /Type /Catalog /Pages 2 0 R >>',b'<< /Type /Pages /Kids [3 0 R] /Count 1 >>',b'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 72 72] >>']
    data=b'%PDF-1.4\n'; offsets=[]
    for i,chunk in enumerate(chunks,1):
        offsets.append(len(data));data+=f'{i} 0 obj\n'.encode()+chunk+b'\nendobj\n'
    xref=len(data);data+=b'xref\n0 4\n0000000000 65535 f \n'+b''.join(f'{offset:010d} 00000 n \n'.encode() for offset in offsets)
    return data+f'trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n'.encode()
def add_doc(page,kind,title,pdf_name=None):
    nav(page,'docs');action(page,'new')
    if page.locator('#editor').count()==0:action(page,kind)
    page.locator('#editor [name=title]').fill(title);page.locator('#editor [name=cat]').select_option('取扱説明書' if kind=='new-manual' else 'その他')
    assert page.locator('#editor [name=issuer], #editor [name=owner], #editor [name=initialStart], #editor [name=initialVersion], #editor [name=initialIssued]').count()==0
    if pdf_name:
        page.locator('#editor #attach-input').set_input_files({'name':'20260102_'+pdf_name,'mimeType':'application/pdf','buffer':synthetic_pdf()})
        page.locator('[data-auto-name=title]').click();expect(page.locator('#editor [name=title]')).to_have_value('20260102__' if kind=='new-manual' else '20260102_'+pdf_name.rsplit('.',1)[0])
        page.locator('#editor [name=title]').fill(title)
        page.locator('#editor #attach-input').set_input_files({'name':pdf_name,'mimeType':'application/pdf','buffer':synthetic_pdf()})
    submit(page);saved(page)
    expect(page.locator('#list-results .selected strong')).to_have_text(title)
    expect(page.locator('#document-info [name=title]')).to_have_value(title)
    expect(page.locator('[data-action=add-version]')).to_have_count(0)
    if pdf_name:
        expect(page.locator('#inline-preview iframe')).to_have_attribute('title',pdf_name)
        src=page.locator('#inline-preview iframe').get_attribute('src')
        page.locator('#document-info [name=notes]').fill('メモ')
        expect(page.locator('#inline-preview iframe')).to_have_attribute('src',src)
        page.locator('#document-info button').click()
        saved(page)
        expect(page.locator('#inline-preview iframe')).to_have_attribute('src',src)
def check_doc_actions(page):
    card=page.locator('.doc-card')
    page.set_viewport_size({'width':360,'height':800})
    assert card.evaluate('el=>el.scrollWidth<=el.clientWidth')
    expect(page.locator('#document-info [name=notes]')).to_have_value('メモ')
    expect(page.locator('#document-info button')).to_be_disabled()
    page.locator('#document-info [name=title]').fill('表示中の入力')
    page.once('dialog',lambda dialog:dialog.dismiss())
    action(page,'mobile-back')
    expect(page.locator('#document-info [name=title]')).to_have_value('表示中の入力')
    page.locator('#document-info [name=title]').fill('テスト説明書')
    for action_name,label,target in [('delete','文書を削除','テスト説明書'),('remove-file','原本を削除','manual.pdf')]:
        button=card.locator(f'[data-action="{action_name}"]')
        expect(button).to_be_hidden()
        menu=card.locator('.delete-menu').filter(has=page.locator(f'[data-action="{action_name}"]'))
        menu.locator('summary').click()
        expect(button).to_have_text(label)
        button.click()
        expect(page.locator('#modal-title')).to_have_text(label)
        expect(page.locator('#modal .modal-fields')).to_contain_text(target)
        page.locator('#modal .modal-actions [data-action=close]').click()
        expect(button).to_be_hidden()
    page.set_viewport_size({'width':1280,'height':720})

def preview_file(page,name,content):
    page.locator('#file-choice').select_option(label=name)
    with page.context.expect_page() as opened:
        page.locator('.original-row').filter(has_text=name).locator('[data-action="preview"]').click()
    tab=opened.value
    try:
        tab.wait_for_url(re.compile(r'^blob:'),timeout=15000)
        expect(tab.locator('body')).to_have_text(content)
        assert tab.evaluate("document.contentType==='text/plain' && window.opener===null")
        expect(page.locator('#modal')).not_to_be_visible()
    finally:
        tab.close()
def dismiss_toast(page):
    expect(page.locator('#toast')).to_have_class('show');page.locator('#toast .toast-close').click();expect(page.locator('#toast')).not_to_have_class('show')
def attach(page,text,name):
    action(page,'attach');page.locator('#attach-input').set_input_files({'name':name,'mimeType':'text/plain','buffer':text});submit(page,'#attach-form');expect(page.locator('#toast')).to_contain_text('原本を追加しました');expect(page.locator('#detail')).to_contain_text(name)
def unlock(page,create=False,remember=False,wrong=False):
    settings(page);action(page,'unlock-vault');page.locator('#unlock-form [name=pass]').fill('wrong' if wrong else 'synthetic test passphrase')
    if create:page.locator('#unlock-form [name=confirm]').fill('synthetic test passphrase')
    if remember:page.locator('#unlock-form [name=remember]').check()
    submit(page,'#unlock-form')
    if wrong:
        expect(page.locator('#toast')).to_contain_text('パスフレーズが違う');dismiss_toast(page);action(page,'close')
    else:
        expect(page.locator('#toast')).to_contain_text('保管庫を解除しました',timeout=15000);connected(page);nav(page,'history')

with tempfile.TemporaryDirectory(prefix='atlas-e2e-') as tmp:
    bundle=Path(tmp)/'mock.js';subprocess.run(['node','scripts/build-e2e.mjs',str(bundle)],cwd=ROOT,check=True)
    port=5400
    with socket.socket() as sock:sock.bind(('127.0.0.1',port))
    origin=f'http://localhost:{port}'
    server=subprocess.Popen(['node','server.mjs'],cwd=ROOT,env={**os.environ,'PORT':str(port)},stdout=subprocess.DEVNULL)
    try:
        for _ in range(100):
            try:
                with socket.create_connection(('127.0.0.1',port),timeout=.1):break
            except OSError:time.sleep(.05)
        else:raise RuntimeError('test server did not start')
        with sync_playwright() as pw:
            exe=os.getenv('ATLAS_CHROMIUM') or shutil.which('chromium') or shutil.which('chromium-browser')
            mac_chrome=Path('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')
            if not exe and mac_chrome.is_file():exe=str(mac_chrome)
            browser=pw.chromium.launch(**({'executable_path':exe} if exe else {}),args=['--disable-dev-shm-usage'])
            errors=[];production=browser.new_context();production.route('**/*',lambda route:route.continue_() if route.request.url.startswith(origin+'/') else route.abort())
            page=production.new_page();page.on('pageerror',lambda err:errors.append(str(err)));page.goto(origin+'/');expect(page.locator('main')).to_contain_text('OneDriveに接続');connection_state(page,'未接続')
            # Verify the real served manifest and image decoding under the production CSP.
            manifest_link=page.locator('link[rel=manifest]');expect(manifest_link).to_have_count(1)
            manifest_url=manifest_link.evaluate('el=>el.href');assert manifest_url==origin+'/manifest.json'
            response=page.request.get(manifest_url);assert response.ok and response.headers['content-type'].startswith('application/manifest+json')
            manifest=response.json();assert (manifest['id'],manifest['start_url'],manifest['scope'],manifest['display'])==('/','/','/','standalone')
            decoded=page.evaluate("""async icons=>Promise.all(icons.map(async icon=>{const img=new Image();img.src=icon.src;await img.decode();return `${img.naturalWidth}x${img.naturalHeight}`}))""",manifest['icons'])
            assert decoded==[i['sizes'] for i in manifest['icons']]
            assert all(page.request.get(origin+i['src']).headers['content-type']=='image/png' for i in manifest['icons'])
            print('PASS PWA manifest and launcher icons',flush=True)
            for k in ['assets','docs','history','instructions','home']:nav(page,k);assert page.url==origin+'/';check_nav_style(page)
            settings(page);expect(page.locator('#client-form')).to_be_visible();client_field=page.get_by_label('クライアントID');expect(client_field).to_have_attribute('autocomplete','username');expect(client_field).to_have_attribute('name','username');expect(client_field).to_have_attribute('type','text');expect(client_field).to_have_value('');expect(page.locator('#client-form input[type=password]')).to_have_count(0);expect(page.locator('#connection-status')).to_have_text('未接続');expect(page.locator('main')).not_to_contain_text('表示テーマ');expect(page.locator('main')).not_to_contain_text('試作版のブラウザ')
            assert len(page.locator('.settings-grid').evaluate('el=>getComputedStyle(el).gridTemplateColumns.split(" ")'))==2
            expect(page.locator('footer')).not_to_be_visible();page.locator('.settings-version button').click();expect(page.locator('#modal')).to_contain_text('アップデート履歴');expect(page.locator('#modal .release-entry')).to_have_count(len(RELEASES));expect(page.locator('#modal .release-entry').first).to_contain_text('v'+RELEASES[0]['version']);expect(page.locator('#modal')).to_contain_text('v0.1.1');action(page,'close')
            page.evaluate('window.scrollTo(0,0)');page.locator('#theme-button').click();expect(page.locator('html')).to_have_attribute('data-theme','dark');expect(page.locator('body')).to_have_css('background-color','rgb(0, 0, 0)');expect(page.locator('.header')).to_have_css('background-color','rgb(17, 17, 17)');page.locator('.connection-settings summary').click();expect(page.locator('#username')).to_have_css('background-color','rgb(17, 17, 17)');expect(page.locator('#client-form .btn.primary')).to_have_css('background-color','rgb(40, 107, 75)');expect(page.locator('#client-form .btn.primary')).to_have_css('border-radius','8px');expect(page.locator('#username')).to_have_css('border-radius','8px');expect(page.locator('.connection-settings').first).to_have_css('border-radius','12px');expect(page.locator('meta[name=theme-color]')).to_have_attribute('content','#000000');nav(page,'home');check_nav_style(page);expect(page.locator('#connection-status')).to_have_count(0)
            page.set_viewport_size({'width':641,'height':844});assert page.evaluate('document.documentElement.scrollWidth<=innerWidth');check_nav_style(page);page.set_viewport_size({'width':390,'height':844});assert page.evaluate('document.documentElement.scrollWidth<=innerWidth');check_nav_style(page,mobile=True);settings(page);assert len(page.locator('.settings-grid').evaluate('el=>getComputedStyle(el).gridTemplateColumns.split(" ")'))==1;assert page.evaluate('document.documentElement.scrollWidth<=innerWidth');expect(page.locator('footer')).to_have_css('background-color','rgb(17, 17, 17)');page.locator('#username').fill(CLIENT);submit(page,'#client-form');expect(page.locator('#toast')).to_contain_text('設定を保存しました');assert page.evaluate("localStorage.getItem('atlas-client-id')")==CLIENT;page.reload();connection_state(page,'未接続');expect(page.locator('body')).to_have_css('background-color','rgb(0, 0, 0)');expect(page.locator('meta[name=theme-color]')).to_have_attribute('content','#000000');settings(page);expect(page.locator('#username')).to_have_value(CLIENT);page.locator('#theme-button').click();expect(page.locator('html')).to_have_attribute('data-theme','light');expect(page.locator('body')).to_have_css('background-color','rgb(246, 247, 245)');expect(page.locator('meta[name=theme-color]')).to_have_attribute('content','#355d55');assert not errors,errors;production.close();print('PASS production boot, SPA, settings, release history, theme and mobile width',flush=True)
            graph=GraphModel();ctx=browser.new_context();ctx.add_init_script(f"if(location.protocol==='http:'&&!localStorage.getItem('atlas-client-id')){{localStorage.setItem('atlas-client-id','{CLIENT}');localStorage.setItem('atlas-account','mock-account-a')}}")
            def intercept(route):
                url=route.request.url
                if url.startswith(origin+'/app.bundle.js'):return route.fulfill(path=bundle,content_type='application/javascript')
                if url.startswith(origin+'/'):return route.continue_()
                if url.startswith('https://graph.microsoft.com/') or url.startswith('https://atlas-test.1drv.com/'):return graph.route(route)
                return route.abort()
            ctx.route('**/*',intercept);page=ctx.new_page();page.on('pageerror',lambda err:errors.append(str(err)));page.goto(origin+'/');connected(page)
            root=graph.find('root','mock-account-a');assert graph.reads==['/v1.0/me/drive/special/approot',f'/v1.0/me/drive/items/{root}/children'],graph.reads
            check_mobile_ui(page);settings(page);expect(page.locator('main')).to_contain_text('未作成');expect(page.locator('#connection-status')).to_have_text('接続済み');assert len(graph.items)==1 and not graph.writes, 'initial read must not create vault or general data'
            # Text-only instructions work without a vault and preserve the exact body on copy/export.
            ctx.grant_permissions(['clipboard-read','clipboard-write'],origin=origin)
            nav(page,'instructions');expect(page.locator('main h1')).to_have_text('指示書');action(page,'new');page.locator('#editor [name=title]').fill('架空の指示書');body='\n指示書本文\n  <tag> 行末  \n';page.locator('#editor [name=body]').fill(body);submit(page);saved(page)
            assert page.locator('.instruction-text').text_content()==body
            assert json.loads(graph.file('general','data.json'))['instructions'][0]['body']==body
            assert graph.find(graph.find('root','mock-account-a'),'vault') is None
            action(page,'copy-instruction');assert page.evaluate('navigator.clipboard.readText()')==body
            with page.expect_download() as downloaded:action(page,'download-instruction')
            assert downloaded.value.suggested_filename=='架空の指示書.txt' and downloaded.value.path().read_bytes()==body.encode()
            action(page,'edit');expect(page.locator('#editor [name=body]')).to_have_value(body);body+='改訂';page.locator('#editor [name=body]').fill(body);submit(page);saved(page)
            page.reload();connected(page);nav(page,'instructions');assert page.locator('.instruction-text').text_content()==body
            page.locator('#instruction-search').fill('改訂');expect(page.locator('#instruction-results')).to_contain_text('架空の指示書');page.locator('#instruction-search').fill('存在しない');expect(page.locator('#instruction-results')).to_contain_text('指示書はありません');page.locator('#instruction-search').fill('')
            action(page,'new');page.locator('#editor [name=title]').fill('削除用指示書');page.locator('#editor [name=body]').fill('架空');submit(page);saved(page);action(page,'delete');page.locator('#confirm-yes').click();expect(page.locator('#toast')).to_contain_text('削除しました',timeout=15000);expect(page.locator('#modal')).not_to_be_visible();assert len(json.loads(graph.file('general','data.json'))['instructions'])==1
            nav(page,'assets');expect(page.locator('#connection-status')).to_have_count(0);expect(page.locator('[data-action=lock-vault]')).to_have_count(0);expect(page.locator('input[name=sort-filter]')).to_have_count(0);assert page.locator('.toolbar .search-field').evaluate('el=>Math.abs(el.getBoundingClientRect().width-el.parentElement.getBoundingClientRect().width)<1');assert page.locator('#status-filter').evaluate('el=>parseFloat(getComputedStyle(el).paddingRight)>=30');action(page,'new');form=page.locator('#editor');form.locator('[name=title]').fill('テスト家電');expect(form.locator('[name=purchase]')).to_have_value(page.evaluate("new Date().toLocaleDateString('sv-SE')"));form.locator('[name=purchase]').fill('2024-02-01');form.locator('#attach-input').set_input_files({'name':'asset-manual.pdf','mimeType':'application/pdf','buffer':synthetic_pdf()});expect(form.locator('.attachment-list')).to_contain_text('asset-manual.pdf');form.locator('[name=model]').fill('TEST-001');form.locator('[data-auto-name=manualTitle]').click();expect(form.locator('[name=manualTitle]')).to_have_value(page.evaluate("new Date().toLocaleDateString('sv-SE').replaceAll('-','')")+'_TEST-001_');form.locator('[name=manualTitle]').fill('テスト家電の取扱説明書');assert form.locator('button[type=submit] .ico').count()==0;assert page.locator('.modal-head').evaluate("el=>getComputedStyle(el).borderBottomWidth==='0px'");assert form.locator('.drop-zone').evaluate("el=>getComputedStyle(el).backgroundColor===getComputedStyle(el.querySelector('input')).backgroundColor");form.locator('[name=price]').fill('1200');assert form.locator('[name=start], [name=owner], [name=place], [name=review]').count()==0;expect(form.locator('[name=end]')).not_to_be_visible();submit(page);saved(page);expect(page.locator('#detail')).to_contain_text('テスト家電の取扱説明書');assert page.url==origin+'/'
            add_doc(page,'new-manual','テスト説明書','manual.pdf');expect(page.locator('[data-action=favorites], [data-action=favorite]')).to_have_count(0);expect(page.locator('input[name=sort-filter]')).to_have_count(0);dismiss_toast(page);check_doc_actions(page);attach(page,b'manual sample','manual.txt');preview_file(page,'manual.txt','manual sample')
            nav(page,'history');unlock(page,create=True,remember=True);add_doc(page,'new-vault','機密テスト文書','secret.pdf');attach(page,b'private sample','secret.txt');preview_file(page,'secret.txt','private sample');attach(page,b'additional','extra.txt')
            nav(page,'history');expect(page.locator('[data-action=copy-history]')).to_have_count(0);expect(page.locator('#era-filter')).to_have_count(0);expect(page.locator('input[name=sort-filter]')).to_have_count(0);action(page,'new');expect(page.locator('.date-pair [name=date]')).to_be_visible();expect(page.locator('.date-pair [name=end]')).to_be_visible();page.locator('#editor [name=title]').fill('機密テスト経歴');page.locator('#editor [name=date]').fill('2026-04');submit(page);saved(page)
            nav(page,'home')
            recent=page.locator('button.recent-history').filter(has_text='機密テスト経歴')
            recent.locator('strong').click()
            expect(page.locator('#detail h2').first).to_have_text('機密テスト経歴')
            nav(page,'assets');action(page,'links');action(page,'link-vault');page.locator('#link-form input[type=checkbox]').first.check();submit(page,'#link-form');saved(page);expect(page.locator('#detail')).to_contain_text('機密テスト文書')
            plain=graph.file('general','data.json');cipher=graph.file('vault','index.enc');assert '機密テスト'.encode() not in plain and '機密テスト'.encode() not in cipher;assert b'secret.txt' not in plain and b'secret.txt' not in cipher;assert b'secret.pdf' not in plain and b'secret.pdf' not in cipher;assert b'extra.txt' not in plain and b'extra.txt' not in cipher
            root=graph.find('root','mock-account-a');general_files=graph.find(graph.find(root,'general'),'manuals');vault_files=graph.find(graph.find(root,'vault'),'files');assert any(x['body']==synthetic_pdf() for x in graph.items.values() if x['parentReference']['id']==general_files);private_files=[x['body'] for x in graph.items.values() if x['parentReference']['id']==vault_files];assert len(private_files)==3 and all(b'%PDF-' not in b and b'private sample' not in b for b in private_files)
            # A fresh tab has no sessionStorage. Simulate loss of the SDK cache after closing the previous tab.
            settings(page);expect(page.locator('#auto-connection-status')).to_have_text('次回起動時に自動接続');expect(page.locator('#remember-status')).to_contain_text('記憶済み')
            page.wait_for_function("""async () => {
                const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('atlas-remembered-key-v1',1);r.onsuccess=()=>resolve(r.result);r.onerror=reject});
                try{const entry=await new Promise((resolve,reject)=>{const r=db.transaction('keys').objectStore('keys').openCursor();r.onsuccess=()=>resolve(r.result?{scope:r.result.key,record:r.result.value}:null);r.onerror=reject});
                if(!entry?.record.display)return false;const e=JSON.parse(entry.record.display),bytes=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
                const clear=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes(e.iv),additionalData:new TextEncoder().encode('Atlas:display:v1:'+entry.scope)},entry.record.key,bytes(e.data));
                return JSON.parse(new TextDecoder().decode(clear)).vault.history.some(x=>x.title==='機密テスト経歴');}finally{db.close()}}
            """)
            page.close();page=ctx.new_page();page.on('pageerror',lambda err:errors.append(str(err)));graph.hold_root=True;writes=len(graph.writes);page.goto(origin+'/',wait_until='domcontentloaded')
            expect(page.locator('main')).to_have_attribute('data-preview','true');nav(page,'history');expect(page.locator('main')).to_contain_text('機密テスト経歴');expect(page.locator('[data-action=new]')).to_be_disabled();assert len(graph.writes)==writes
            graph.hold_root=False;assert graph.held_root is not None;graph.route(graph.held_root);graph.held_root=None
            connected(page);expect(page.locator('main')).to_have_attribute('data-preview','false');expect(page.locator('main')).to_contain_text('機密テスト経歴');expect(page.locator('[data-action=new]')).to_be_enabled();expect(page.locator('#toast')).not_to_have_class('show')
            assert page.evaluate("sessionStorage.getItem('atlas-e2e-login-count')") is None
            page.evaluate("localStorage.setItem('atlas-e2e-auth-mode','cache-missing')");page.reload();connected(page);nav(page,'history');expect(page.locator('main')).to_contain_text('機密テスト経歴');expect(page.locator('#toast')).not_to_have_class('show')
            assert page.evaluate("Number(sessionStorage.getItem('atlas-e2e-sso-count'))")>=1 and page.evaluate("sessionStorage.getItem('atlas-e2e-login-count')") is None
            assert page.evaluate("sessionStorage.getItem('atlas-e2e-sso-hint')")=='mock-account-a'
            page.evaluate("localStorage.setItem('atlas-e2e-auth-mode','silent-recover')");page.reload();connected(page);nav(page,'history');expect(page.locator('main')).to_contain_text('機密テスト経歴');expect(page.locator('#toast')).not_to_have_class('show');assert page.evaluate("sessionStorage.getItem('atlas-e2e-login-count')") is None
            # Model a Microsoft session that needs consent: prompt=none fails, normal redirect succeeds.
            page.evaluate("localStorage.setItem('atlas-e2e-auth-mode','recover');sessionStorage.setItem('atlas-startup-reconnect',localStorage.getItem('atlas-client-id')+':'+localStorage.getItem('atlas-account'))");page.reload();connected(page);nav(page,'history');expect(page.locator('main')).to_contain_text('機密テスト経歴');expect(page.locator('#toast')).not_to_have_class('show')
            assert page.evaluate("Number(sessionStorage.getItem('atlas-e2e-login-count'))")==1
            assert page.evaluate("JSON.parse(sessionStorage.getItem('atlas-e2e-login-request'))")=={'loginHint':'mock-account-a'}
            other=ctx.new_page();other.on('pageerror',lambda err:errors.append(str(err)));other.goto(origin+'/');connected(other);nav(other,'history');expect(other.locator('main')).to_contain_text('機密テスト経歴')
            settings(page);action(page,'lock-vault');expect(other.locator('main')).not_to_contain_text('機密テスト経歴');expect(other.locator('main')).to_contain_text('解除');nav(page,'assets');expect(page.locator('main')).not_to_contain_text('機密テスト文書');action(page,'edit');page.locator('#editor [name=title]').fill('更新テスト家電');submit(page);saved(page);assert graph.file('vault','index.enc')==cipher
            nav(other,'assets');action(other,'edit');other.locator('#editor [name=title]').fill('古い更新');submit(other);failed_save(other);assert '更新テスト家電'.encode() in graph.file('general','data.json');action(other,'discard-save')
            other.mouse.click(2,2)
            expect(other.locator('#modal')).to_be_visible()
            expect(other.locator('#modal .modal-fields p')).to_have_css('margin','0px')
            other.locator('#confirm-yes').click();connected(other);expect(other.locator('main')).to_contain_text('更新テスト家電')
            nav(page,'history');unlock(page,wrong=True);unlock(page);expect(page.locator('main')).to_contain_text('機密テスト経歴');settings(page);expect(page.locator('#remember-status')).to_contain_text('記憶していません');action(page,'remember-browser');expect(page.locator('#remember-status')).to_be_hidden();page.locator('.connection-settings summary').click();expect(page.locator('#remember-status')).to_contain_text('記憶済み');page.reload();connected(page);nav(page,'history');expect(page.locator('main')).to_contain_text('機密テスト経歴');expect(page.locator('#remember-status')).to_have_count(0);nav(page,'assets');before=graph.file('general','data.json');graph.fail=True;action(page,'edit');page.locator('#editor [name=title]').fill('再試行テスト');submit(page);failed_save(page)
            assert graph.file('general','data.json')==before, 'failed save changed the committed data'
            expect(page.locator('#detail')).to_contain_text('更新テスト家電');graph.fail=False;action(page,'retry-save');saved(page)
            expect(page.locator('#pending-status')).not_to_be_visible();expect(page.locator('main')).to_contain_text('再試行テスト');assert '再試行テスト'.encode() in graph.file('general','data.json')
            settings(page);action(page,'switch-account');connected(page);nav(page,'assets');expect(page.locator('main')).not_to_contain_text('再試行テスト');expect(other.locator('main')).not_to_contain_text('更新テスト家電');assert not errors,errors
            page.evaluate("localStorage.setItem('atlas-e2e-auth-mode','blocked')");page.reload();connection_state(page,'再接続が必要')
            count=page.evaluate("Number(sessionStorage.getItem('atlas-e2e-login-count'))");page.reload();connection_state(page,'再接続が必要');assert page.evaluate("Number(sessionStorage.getItem('atlas-e2e-login-count'))")==count
            page.evaluate("localStorage.removeItem('atlas-e2e-auth-mode')");settings(page);action(page,'login');connected(page);settings(page);action(page,'logout');connection_state(page,'未接続');page.reload();connection_state(page,'未接続');assert page.evaluate("Number(sessionStorage.getItem('atlas-e2e-login-count'))")==count
            assert not errors,errors
            print('PASS mock account, general/vault CRUD, originals, remember, cross-tab lock, failure, conflict, switch',flush=True);browser.close()
    finally:server.terminate();server.wait(timeout=10)
