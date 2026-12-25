const {chromium}=require('playwright');
const {spawn}=require('node:child_process');
const fs=require('node:fs');
const {join}=require('node:path');
const assert=require('node:assert/strict');
const {History}=require('../../dist/src/history');
async function contrast(page){
  const ratios=await page.evaluate(()=>{
    const luminance=color=>{
      const linear=color.match(/\d+/g).slice(0,3).map(x=>Number(x)/255)
        .map(v=>v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4);
      return linear[0]*.2126+linear[1]*.7152+linear[2]*.0722;
    };
    return ['.sd-summary','.sd-note','.sd-filters label','.sd-button','.sd-rankings .sd-link',
      '.sd-rankings th','.sd-rankings td','.sd-rankings .sd-tabs button'].map(selector=>{
      const el=document.querySelector(selector);
      let bg=el;
      while(getComputedStyle(bg).backgroundColor==='rgba(0, 0, 0, 0)') bg=bg.parentElement;
      const a=luminance(getComputedStyle(el).color),b=luminance(getComputedStyle(bg).backgroundColor);
      return [selector,(Math.max(a,b)+.05)/(Math.min(a,b)+.05)];
    });
  });
  for(const [selector,ratio] of ratios) assert.ok(ratio>=4.5,selector+' contraste '+ratio);
}
async function assistant(page){
  const click=name=>page.getByRole('button',{name,exact:typeof name==='string'}).click();
  const nav=name=>page.getByRole('navigation',{name:'Principal'}).getByRole('button',{name}).click();
  await nav('Mis equipos');
  // El apartado se abre en el reglamento más reciente con red. Este recorrido usa Reg. G, donde existe Flutter Mane.
  const format=page.locator('.sd-work').getByRole('combobox',{name:'Reglamento'});
  await format.locator('option[value="gen9championsvgc2026regma"]').waitFor({state:'attached'});
  await format.selectOption('gen9vgc2024regg');
  await click(/Calcular daño/);
  await page.getByLabel('Set del atacante',{exact:true}).fill('Flutter Mane\nAbility: Protosynthesis\nLevel: 50\n- Moonblast');
  await page.getByLabel('Set del defensor').fill('Incineroar\nAbility: Intimidate\nLevel: 50\n- Fake Out');
  await click('Calcular');
  await page.getByText(/Flutter Mane → Incineroar/).waitFor();
  await click('← Volver');
  await click(/Crear equipo hablando/);
  await page.getByLabel('Petición').fill('Quiero un equipo de espacio raro');
  await click('Enviar');
  await page.getByRole('button',{name:'Aceptar'}).nth(1).waitFor();
  await page.getByRole('button',{name:'Editar',exact:true}).first().click();
  await page.getByText('Editor de equipos').waitFor();
  await page.getByPlaceholder('Equipo sin nombre').fill('Prueba integrada');
  await click('Guardar equipo');
  await page.getByText('Versión 1 guardada.').waitFor();
  await page.reload();
  await nav('Mis equipos');
  await page.getByText('Prueba integrada',{exact:true}).waitFor();
  for(const ma of [false,true]){
    for(let i=0;i<15 && require('node:os').freemem()<900*1048576;i++)
      await require('node:timers/promises').setTimeout(1000);
    if(require('node:os').freemem()<900*1048576) throw Error('Menos de 900 MiB libres para practicar');
    if(ma){
      await nav('Mis equipos');
      const select=page.locator('.sd-work').getByRole('combobox',{name:'Reglamento'});
      // Se espera a los equipos de M-A. Una opción de una lista cerrada nunca es «visible» para Playwright.
      const teams=page.waitForResponse(r=>r.url().includes('/api/teams-local?format=gen9championsvgc2026regma'));
      await select.selectOption('gen9championsvgc2026regma');
      assert.ok((await teams).ok());
      assert.equal(await select.inputValue(),'gen9championsvgc2026regma');
      const request=page.waitForRequest(r=>r.url().includes('/api/reference?'));
      await page.locator('.sd-grid article button').first().click();
      assert.equal(new URL((await request).url()).searchParams.get('format'),'gen9championsvgc2026regma');
      await click('Cerrar');
      await click('Jugar con este equipo');
    }else await click('Jugar con este');
    const preview=page.getByRole('heading',{name:'Elige a tus cuatro'});
    await preview.waitFor();
    if(ma) await page.locator('.vgc-badge',{hasText:'M-A'}).waitFor();
    const team=page.locator('.vgc-cards button');
    const mine=await team.allTextContents();
    await page.reload();                       // la dirección conserva el apartado #jugar
    await preview.waitFor();
    assert.deepEqual(await team.allTextContents(),mine);
    for(let i=0;i<4;i++) await team.nth(i).click();
    await click('Empezar combate');
    const turn=page.getByRole('heading',{name:'Turno 1'});
    await turn.waitFor();
    const log=await page.locator('.vgc-story .vgc-log').innerText();
    await page.reload();
    await turn.waitFor();
    assert.equal(await page.locator('.vgc-story .vgc-log').innerText(),log);
    if(!ma){
      // Elige la primera acción de cada Pokémon. Si el simulador la rechaza, prueba la siguiente.
      const slots=page.locator('.vgc-slots button');
      let advanced=false;
      for(let pick=0;pick<4 && !advanced;pick++){
        for(let i=0;i<await slots.count();i++){
          await slots.nth(i).click();
          const usable=page.locator('.vgc-moves button:enabled, .vgc-switches button:enabled');
          const total=await usable.count();
          if(total) await usable.nth(pick%total).click();
        }
        const response=page.waitForResponse(r=>r.url().endsWith('/api/practice'));
        await click('Confirmar turno');
        const state=await (await response).json();
        if(!state.error){assert.ok(state.step>1);advanced=true;}
      }
      assert.ok(advanced);
    }
    await click('Abandonar');
    if(!ma){
      await click('Revisar mis jugadas');
      await page.getByText('Turno 1 · lo que veías').waitFor();
      await click('Simular este turno');
      await page.getByRole('button',{name:'Reiniciar línea'}).waitFor();
      await click('← Prácticas guardadas');
      await click('← Volver');
      await nav('Jugar');
    }
    await click('Revancha');
    await preview.waitFor();
    assert.deepEqual(await team.allTextContents(),mine);
    await click('Abandonar');
    await page.getByRole('button',{name:'Revancha'}).waitFor();
    console.log(ma?'M-A':'Reg. G','recuperación y revancha OK');
  }
}
async function check(){
  const dir=fs.mkdtempSync(join(require('node:os').tmpdir(),'vgc-ui-'));
  const file=join(dir,'ui.sqlite');
  const db=new History(file);
  const six=['Flutter Mane','Charizard-Mega-X','Charizard-Mega-Y','Urshifu-Rapid-Strike','Landorus-Therian','Ho-Oh'];
  db.save({roomId:'battle-gen9vgc2024regg-1',players:{p1:'a',p2:'b'},teams:{p1:six,p2:six},
    elo:{p1:1400,p2:1600},winner:'a',isBo3:false});
  const other=['Zacian','Zamazenta','Zapdos','Zoroark-Hisui','Zekrom','Zygarde'];
  db.save({roomId:'battle-gen9vgc2024reggbo3-2',players:{p1:'a',p2:'b'},teams:{p1:other,p2:other},
    elo:{p1:1500,p2:null},winner:'b',isBo3:true});
  db.close();
  const before=fs.readFileSync(file);
  const server=spawn(process.execPath,['dist/src/api.js','--history'],{
    env:{...process.env,VGC_HISTORY_DB:file,VGC_OWN_TEAMS:join(dir,'teams.json'),VGC_REVIEWS:join(dir,'reviews.json'),VGC_TEACHING:join(dir,'teaching.sqlite'),PORT:'0'},stdio:['ignore','pipe','inherit']});
  let browser;
  try {
    const url=await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('Panel timeout')),15000);
      server.stdout.on('data',data=>{
        const match=String(data).match(/http:\/\/127\.0\.0\.1:\d+/);
        if(match){clearTimeout(timer);resolve(match[0]);}
      });
    });
    browser=await chromium.launch({executablePath:process.env.VGC_CHROME});
    for(const width of [360,1280]){
      const page=await browser.newPage({viewport:{width,height:800},colorScheme:'dark'});
      page.setDefaultTimeout(16000);
      const errors=[];
      page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
      // Exercise both successful image decoding and offline fallback without external traffic.
      await page.route('https://play.pokemonshowdown.com/sprites/**',route=>{
        if(/\/hooh\.(png|gif)$/.test(route.request().url())) return route.abort(); // también la animada de reserva
        return route.fulfill({contentType:'image/png',body:Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')});
      });
      await page.goto(url);
      await page.getByRole('heading',{name:'¿Echamos una partida?'}).waitFor();
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      await page.locator('nav button').last().click();
      const theme=page.locator('.sd-theme');
      await theme.press('Enter');
      await page.reload();
      await page.locator('main:not(.sd-dark)').waitFor();
      await page.locator('.sd-rankings').waitFor();
      await contrast(page);
      if(process.env.VGC_SCREENSHOTS) await page.screenshot({path:join(process.env.VGC_SCREENSHOTS,width+'-light.png'),fullPage:true});
      await theme.click();
      await page.reload();
      await page.locator('main.sd-dark').waitFor();
      await page.locator('.sd-summary').filter({hasText:'1500'}).waitFor();
      await contrast(page);
      if(process.env.VGC_SCREENSHOTS) await page.screenshot({path:join(process.env.VGC_SCREENSHOTS,width+'.png'),fullPage:true});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      const link=page.locator('.sd-rankings tbody .sd-link').first();
      for(const [name,id] of [['Charizard-Mega-X','charizard-megax'],['Charizard-Mega-Y','charizard-megay'],['Urshifu-Rapid-Strike','urshifu-rapidstrike']]){
        const sprite=page.getByRole('button',{name,exact:true}).locator('img');
        assert.equal(await sprite.getAttribute('src'),'https://play.pokemonshowdown.com/sprites/gen5/'+id+'.png');
        await sprite.scrollIntoViewIfNeeded();
        await sprite.evaluate(img=>img.decode());
      }
      await page.getByRole('button',{name:'Ho-Oh'}).locator('svg').waitFor();
      await link.press('Enter');
      await page.locator('dialog[open]').waitFor();
      assert.match(await page.locator('dialog h2 img').getAttribute('src'),/charizard-megax.png$/);
      await page.keyboard.press('Escape');
      await page.locator('dialog').waitFor({state:'detached'});
      assert.ok(await link.evaluate(el=>el===document.activeElement));
      await link.click();
      await page.locator('dialog .sd-link').first().click();
      const search=page.locator('.sd-rankings input[type=search]');
      await page.locator('.sd-rankings button[aria-pressed=true]').filter({hasText:'Equipos de seis'}).waitFor();
      assert.match(await search.inputValue(),/Flutter Mane/);
      assert.ok(await search.evaluate(el=>el===document.activeElement));
      await page.locator('.sd-weight summary').click();
      await page.locator('.sd-weight input[type=range]').press('End');
      const points=page.locator('.sd-rankings tbody td:last-child').first();
      assert.equal(await points.innerText(),'50.0');
      await page.locator('.sd-confidence input').check();
      assert.equal(await points.innerText(),'9.5');
      await page.getByText('Restablecer orden por uso').click();
      assert.equal(await page.locator('.sd-confidence input').isChecked(),false);
      await page.getByText('Equipos destacados por Elo').click();
      await page.getByText('Todos los equipos filtrados',{exact:true}).click();
      await page.getByLabel('Primeros equipos').first().fill('1');
      await page.getByRole('button',{name:'Guardar selección local'}).click();
      await page.getByText('Solo salas BO3',{exact:true}).click();
      await page.getByRole('button',{name:'Guardar selección local'}).click();
      await page.reload();
      await page.getByText('Equipos destacados por Elo').click();
      await page.getByText('Todos los equipos filtrados',{exact:true}).click();
      await page.getByText('Solo salas BO3',{exact:true}).click();
      await page.getByText(/Selección guardada.*Todos los equipos filtrados.*Top 1 ·/).click();
      await page.getByText(/Selección guardada.*Solo salas BO3.*Top 10/).click();
      const saved=page.locator('.sd-analysis details details details li');
      assert.equal(await saved.count(),2);
      assert.match(await saved.first().innerText(),/Charizard-Mega-X/);
      assert.match(await saved.last().innerText(),/gen9vgc2024reggbo3-2/);
      await page.getByText('Cobertura y tendencias').click();
      await page.getByText(/Salas BO3 sin vínculo de serie confirmado · 1 de 1/).waitFor();
      await page.getByRole('button',{name:'Tríos'}).click();
      await page.locator('.sd-rankings input[type=search]').fill('Landorus-Therian');
      assert.equal(await page.locator('.sd-rankings tbody tr').count(),10);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      const elo=page.locator('[name=minElo]');
      await elo.fill('1600');
      await elo.press('Enter');
      await page.getByText('No hay partidas con estos filtros.').waitFor();
      await page.locator('nav button').first().press('Enter');
      await page.locator('nav button').last().click();
      assert.equal(await elo.inputValue(),'1600');
      console.log(width,'px OK');
      if(width===1280) await assistant(page);
      assert.deepEqual(errors,[]);
      await page.close();
    }
    assert.ok(fs.readFileSync(file).equals(before));
  } finally {
    await browser?.close();
    if(server.exitCode===null){
      const ended=require('node:events').once(server,'exit');
      server.kill();
      await ended;
    }
    fs.rmSync(dir,{recursive:true,force:true});
  }
}
check().catch(e=>{console.error(e);process.exitCode=1});
