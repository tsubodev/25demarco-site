"""Check map stages, camera moments and Chidi's opening cloud in Chromium."""
import argparse
import json
from math import dist
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

parser = argparse.ArgumentParser()
parser.add_argument('--url', default='http://127.0.0.1:8000/')
args = parser.parse_args()
root = Path(__file__).resolve().parents[1]
catalog = json.loads((root / 'assets/cloud-catalog.json').read_text())
datasets = {dataset['code']: dataset.get('sources', []) for person in catalog.values() for dataset in person}
stages = {
    '1': [('6717', 4), ('6718', 4), ('6719', 5), ('6720', 1), (None, 0),
          ('6722', 2), ('6723', 3), ('6724', 3), ('6725', 3)],
    '2': [('6727', 2), ('6728', 2), ('6729', 1)],
    '3': [('6732', 4)],
    '4': [('6733', 5), ('6735', 5), ('6736', 6)],
}


def wait_for_cloud(page, code):
    page.wait_for_function(
        '(code) => window.viewer?.scene.pointclouds.some(c => c.visible && c.userData.datasetCode === code && c.numVisiblePoints > 0)',
        arg=code, timeout=45000,
    )
    visible = page.evaluate('viewer.scene.pointclouds.filter(c => c.visible).map(c => c.name)')
    assert visible == [source['name'] for source in datasets[code]]


with sync_playwright() as p:
    browser = p.chromium.launch(executable_path='/usr/bin/chromium', args=[
        '--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    ])
    page = browser.new_page(viewport={'width': 1450, 'height': 1024})
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('response', lambda response: errors.append(response.url) if response.status >= 400 else None)
    page.emulate_media(reduced_motion='reduce')
    page.goto(args.url)
    page.locator('.start-button').click()
    indicator = page.locator('#page-indicator')
    next_page = page.locator('#page-next')
    previous_page = page.locator('#page-previous')
    map_image = page.locator('#route-map')
    panel = page.locator('#tiago-moments')
    moment_buttons = panel.locator('[data-moment]:not([data-moment="overview"])')
    reference = page.locator('#moment-reference')

    for person, steps in stages.items():
        page.locator(f'[data-person="{person}"]').click()
        expect(previous_page).to_be_disabled()
        for step, (code, count) in enumerate(steps, start=1):
            expect(indicator).to_contain_text(f'{step} / {len(steps)}')
            assert page.url.endswith(f'#puxador-{person}/pagina-{step}')
            expect(map_image).to_be_visible()
            page.wait_for_function('document.querySelector("#route-map").naturalWidth > 0')
            expect(moment_buttons).to_have_count(count)
            if code:
                wait_for_cloud(page, f'GPBK{code}')
                if code == '6733':
                    expect(moment_buttons.first).to_have_attribute('aria-pressed', 'true')
                    expect(page.locator('#moment-title')).to_have_text('Encontro com Chidi')
                else:
                    expect(page.locator('#moment-description')).to_be_hidden()
            else:
                assert page.evaluate('!window.viewer || viewer.scene.pointclouds.every(c => !c.visible)')
                expect(page.locator('#viewer-status')).to_contain_text('Esta etapa tem mapa e relato.')
            if step < len(steps):
                next_page.click()
        expect(next_page).to_be_disabled()
        page.locator('.menu-button').click()

    page.locator('[data-person="4"]').click()
    expect(indicator).to_contain_text('GPBK6736 · 3 / 3')
    previous_page.click()
    expect(indicator).to_contain_text('GPBK6735 · 2 / 3')
    page.go_back()
    expect(indicator).to_contain_text('GPBK6736 · 3 / 3')
    page.go_forward()
    expect(indicator).to_contain_text('GPBK6735 · 2 / 3')

    for person in ('2', '4'):
        pages = stages[person]
        map_urls = set()
        page.goto(args.url + f'#puxador-{person}/pagina-1')
        for index, (code, _) in enumerate(pages, start=1):
            code = f'GPBK{code}'
            wait_for_cloud(page, code)
            map_url = map_image.get_attribute('src')
            assert map_url not in map_urls
            map_urls.add(map_url)
            for angle, moment in enumerate(moment_buttons.all()):
                if code == 'GPBK6733' and angle == 1:
                    page.emulate_media(reduced_motion='no-preference')
                    assert moment.evaluate('button => { button.click(); return document.querySelector(".viewer-frame").classList.contains("is-switching-cloud"); }')
                    page.emulate_media(reduced_motion='reduce')
                else:
                    moment.click()
                angle_code = 'GPBK6734' if code == 'GPBK6733' and angle > 0 else code
                wait_for_cloud(page, angle_code)
                expect(moment).to_have_attribute('aria-pressed', 'true')
                expect(reference).to_be_hidden()
                expect(map_image).to_have_attribute('src', map_url)
                expect(indicator).to_contain_text(f'{angle_code} · {index} / {len(pages)}')
            if code == 'GPBK6733':
                page.locator('[data-moment="overview"]').click()
                wait_for_cloud(page, 'GPBK6734')
                moment_buttons.first.click()
                wait_for_cloud(page, 'GPBK6733')
                expect(indicator).to_contain_text('GPBK6733 · 1 / 3')
            if index < len(pages):
                next_page.click()

    assert not errors, errors
    page.close()
    motion = browser.new_page(viewport={'width': 1450, 'height': 1024})
    motion.emulate_media(reduced_motion='no-preference')
    motion.goto(args.url + '#puxador-1/pagina-1')
    wait_for_cloud(motion, 'GPBK6717')
    before, immediate, samples, destination = motion.evaluate('''async () => {
      const position = () => viewer.scene.view.position.toArray();
      const { storyboardMoments } = await import('./assets/storyboard-moments.js?v=chidi-6733-6734');
      const destination = storyboardMoments.GPBK6717[0].position;
      const before = position();
      document.querySelector('[data-moment="0"]').click();
      const immediate = position();
      const samples = [];
      const deadline = performance.now() + 6000;
      while (performance.now() < deadline) {
        await new Promise(requestAnimationFrame);
        const sample = position();
        samples.push(sample);
        if (sample.every((x, index) => Math.abs(x - destination[index]) < 1e-6)) break;
      }
      return [before, immediate, samples, destination];
    }''')
    assert before == immediate
    assert dist(samples[-1], destination) < 1e-6
    assert any(dist(sample, before) > 1e-6 and dist(sample, destination) > 1e-6 for sample in samples)
    expect(motion.locator('#moment-title')).to_have_text('Shopping Mix')
    expect(motion.locator('#moment-caption')).not_to_be_empty()
    motion.locator('[data-moment="overview"]').click()
    expect(motion.locator('#moment-description')).to_be_hidden()

    motion.close()
    isolated = browser.new_page(viewport={'width': 1450, 'height': 1024})
    affected_url = '**/pointclouds/puxador-1/6718/static/6718.1_converted/cloud.js'
    isolated.route(affected_url, lambda route: route.fulfill(status=404, body='Missing descriptor'))
    isolated.goto(args.url + '#puxador-1/pagina-2')
    expect(isolated.locator('#viewer-status')).to_contain_text('Não foi possível carregar a nuvem GPBK6718', timeout=15000)
    isolated.locator('#page-next').click()
    wait_for_cloud(isolated, 'GPBK6719')
    isolated.unroute(affected_url)
    isolated.locator('#page-previous').click()
    wait_for_cloud(isolated, 'GPBK6718')
    print('PASS: 16 map stages, Chidi opening cloud, independent stages for Mônica, camera transition, history and 404 retry')
    browser.close()
