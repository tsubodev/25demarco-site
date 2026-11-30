import { storyboardMoments } from './storyboard-moments.js?v=chidi-6733-6734';
import { installWheelInput } from './wheel-input.js';
import { routePages } from './route-pages.js?v=bolinhas';
import { peopleContent } from './people.js?v=quem-puxa';
import { pointClouds as routes } from './point-clouds.js?v=chidi-6733-6734';

const menuButton = document.querySelector('.menu-button');
const startButton = document.querySelector('.start-button');
const helpButton = document.querySelector('.help-button');
const navigationHelp = document.querySelector('#navigation-help');
const introCopy = document.querySelector('#intro-copy');
const startMenu = document.querySelector('#start-menu');
const workspace = document.querySelector('#workspace');
const people = [...document.querySelectorAll('[data-person]')];
const firstPerson = people[0];
const homeContent = document.querySelector('#home-content');
const peopleMenu = document.querySelector('#people-menu');
const status = document.querySelector('#viewer-status');
const interactionButton = document.querySelector('#viewer-interaction');
const viewerFrame = document.querySelector('.viewer-frame');
const renderArea = document.querySelector('#potree_render_area');
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const momentReference = document.querySelector('#moment-reference');
const pageIndicator = document.querySelector('#page-indicator');
const catalog = new Map(Object.values(routes).flat().map(dataset => [dataset.code, dataset]));
const stages = Object.fromEntries(Object.entries(routePages).map(([person, pages]) => [
  person,
  pages.map(page => ({
    map: page.map,
    lead: page.clouds.find(code => catalog.get(code)?.sources?.length),
    moments: page.clouds.flatMap(code => (storyboardMoments[code] ?? []).map(moment => ({ ...moment, code }))),
  })),
]));

function setInteraction(active) {
  viewerFrame.classList.toggle('is-interacting', active);
  interactionButton.setAttribute('aria-pressed', String(active));
  interactionButton.textContent = active ? 'VOLTAR À ROLAGEM' : 'EXPLORAR NUVEM';
}
interactionButton.addEventListener('click', () => {
  setInteraction(interactionButton.getAttribute('aria-pressed') !== 'true');
});

let viewer;
let viewerReady;
let three;
let selectedPerson = '1';
let hasEntered = false;
let menuExpanded = false;
const clouds = new Map();
const currentPages = new Map();
const previousPage = document.querySelector('#page-previous');
const nextPage = document.querySelector('#page-next');

let selectedDataset;
let selectedMoment;
let cameraFrame;
let cloudSwitchTimer;

function stopCameraTransition() {
  cancelAnimationFrame(cameraFrame);
}

function cancelCloudSwitch() {
  clearTimeout(cloudSwitchTimer);
  viewerFrame.classList.remove('is-switching-cloud');
}

renderArea.addEventListener('pointerdown', stopCameraTransition);
renderArea.addEventListener('wheel', stopCameraTransition, { capture: true, passive: true });

function currentStage() {
  return stages[selectedPerson][currentPages.get(selectedPerson)];
}

function showSubpage(index, writeHistory = true) {
  cancelCloudSwitch();
  const count = stages[selectedPerson].length;
  index = Math.max(0, Math.min(count - 1, index));
  currentPages.set(selectedPerson, index);
  const stage = currentStage();
  const {name} = peopleContent[selectedPerson];
  const map = document.querySelector('#route-map');
  map.src = stage.map;
  map.hidden = false;
  map.alt = `Mapa do percurso de ${name}, etapa ${index + 1} de ${count}`;
  previousPage.disabled = index === 0;
  nextPage.disabled = index === count - 1;
  setupMomentViews(stage);
  selectMoment(stage.lead || !stage.moments.length ? 'overview' : '0');
  const hash = `#puxador-${selectedPerson}/pagina-${index + 1}`;
  if (writeHistory && location.hash !== hash) history.pushState(null, '', hash);
}

previousPage.addEventListener('click', () => showSubpage(currentPages.get(selectedPerson) - 1));
nextPage.addEventListener('click', () => showSubpage(currentPages.get(selectedPerson) + 1));

function visibleClouds(record) {
  return record.pointclouds.filter(cloud => cloud.visible);
}

const momentsPanel = document.querySelector('#tiago-moments');
const momentViews = document.querySelector('#moment-views');
const momentDescription = document.querySelector('#moment-description');
function setupMomentViews(stage) {
  momentViews.querySelectorAll('[data-moment]:not([data-moment="overview"])').forEach(button => button.remove());
  momentViews.querySelector('[data-moment="overview"]').hidden = !stage.lead;
  for (const [index, moment] of stage.moments.entries()) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.moment = index;
    button.textContent = `${moment.number}. ${moment.title}`;
    momentViews.append(button);
  }
}

function selectMoment(selection, animateCamera = false) {
  stopCameraTransition();
  const stage = currentStage();
  selectedMoment = stage.moments[selection];
  selectedDataset = selectedMoment?.code ?? stage.lead;
  for (const button of momentViews.querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.dataset.moment === selection));
  }
  momentDescription.hidden = !selectedMoment;
  if (selectedMoment) {
    document.querySelector('#moment-title').textContent = selectedMoment.title;
    document.querySelector('#moment-caption').textContent = selectedMoment.caption;
  }
  const label = selectedDataset ? ` · ${selectedDataset}` : '';
  pageIndicator.textContent = `${peopleContent[selectedPerson].name}${label} · ${currentPages.get(selectedPerson) + 1} / ${stages[selectedPerson].length}`;
  renderRoute();
  const dataset = catalog.get(selectedDataset);
  if (!dataset?.sources?.length) return;
  const record = clouds.get(selectedDataset);
  if (record?.ready) frameSelectedClouds(record, animateCamera);
  else loadViewer(dataset);
}

function frameMomentsOverview(pointclouds, animate) {
  const direction = viewer.scene.view.clone();
  direction.yaw = Math.PI / 4;
  direction.pitch = -Math.PI / 4;
  const sphere = viewer.getBoundingBox(pointclouds).getBoundingSphere(new three.Sphere());
  const aspect = viewerFrame.clientWidth / Math.max(1, viewerFrame.clientHeight);
  const verticalHalfFov = Math.PI / 6;
  const horizontalHalfFov = Math.atan(Math.tan(verticalHalfFov) * aspect);
  const distance = sphere.radius / Math.sin(Math.min(verticalHalfFov, horizontalHalfFov));
  const position = sphere.center.clone().addScaledVector(direction.direction, -distance);
  moveCameraTo(position, sphere.center, 60, animate);
}

momentViews.addEventListener('click', event => {
  const button = event.target.closest('[data-moment]');
  if (!button) return;
  const selection = button.dataset.moment;
  const stage = currentStage();
  const nextCode = stage.moments[selection]?.code ?? stage.lead;
  cancelCloudSwitch();
  const crossCloud = nextCode !== selectedDataset && catalog.get(nextCode)?.sources?.length
    && clouds.get(selectedDataset)?.ready && !reduceMotion.matches;
  if (crossCloud) {
    stopCameraTransition();
    viewerFrame.classList.add('is-switching-cloud');
    cloudSwitchTimer = setTimeout(() => selectMoment(selection), 180);
  } else {
    selectMoment(selection, nextCode === selectedDataset && !reduceMotion.matches);
  }
});

function syncCloudVisibility() {
  for (const [code, entry] of clouds) {
    for (const cloud of entry.pointclouds || []) {
      cloud.visible = code === selectedDataset && entry.ready;
    }
  }
}

function renderRoute() {
  const dataset = catalog.get(selectedDataset);
  const available = Boolean(dataset?.sources?.length);
  const record = clouds.get(selectedDataset);
  const loaded = available && Boolean(record?.ready);
  const showReference = Boolean(selectedMoment?.reference && (!available || record?.error));
  if (showReference) {
    momentReference.src = selectedMoment.reference;
    momentReference.alt = `Referência do storyboard: ${selectedMoment.title}`;
  }
  momentReference.hidden = !showReference;
  momentsPanel.hidden = !currentStage().moments.length;
  viewerFrame.classList.toggle('route-pending', !available);
  syncCloudVisibility();
  interactionButton.hidden = !loaded;
  status.hidden = loaded || (!available && showReference);
  status.textContent = !available
    ? 'Esta etapa tem mapa e relato.'
    : record?.error
      ? `Não foi possível carregar a nuvem ${dataset.code}. Selecione o ângulo ou reabra esta etapa para tentar novamente.`
      : 'Carregando o percurso…';
}

function displayTransformFor(route) {
  // World axes: retain Y then X, and apply the final Y adjustment about the same origin.
  return new three.Matrix4().makeRotationY((route.worldYAdjustmentDegrees || 0) * Math.PI / 180)
    .multiply(new three.Matrix4().makeRotationX((route.rotationXDegrees || 0) * Math.PI / 180))
    .multiply(new three.Matrix4().makeRotationY((route.rotationYDegrees || 0) * Math.PI / 180));
}

function frameCloud(pointclouds) {
  // Frame just this route, rather than the bounding boxes of cached hidden clouds.
  const frame = new three.Object3D();
  frame.boundingBox = viewer.getBoundingBox(pointclouds);
  viewer.zoomTo(frame, 1);
  viewer.controls.stop();
}

function frameSelectedClouds(record, animateCamera = false) {
  viewerFrame.classList.remove('is-switching-cloud');
  if (selectedMoment?.position) {
    const { position, target, fov, aspect: referenceAspect } = selectedMoment;
    const aspect = viewerFrame.clientWidth / Math.max(1, viewerFrame.clientHeight);
    const fit = Math.max(1, referenceAspect / aspect);
    const adjustedFov = Math.min(95, 360 / Math.PI * Math.atan(Math.tan(fov * Math.PI / 360) * fit));
    moveCameraTo(new three.Vector3(...position), new three.Vector3(...target), adjustedFov, animateCamera);
    return;
  }
  const pointclouds = visibleClouds(record);
  if (currentStage().moments.length) frameMomentsOverview(pointclouds, animateCamera);
  else if (pointclouds.length) {
    viewer.setFOV(60);
    frameCloud(pointclouds);
  }
}

function moveCameraTo(position, target, fov, animate) {
  viewer.controls.stop();
  viewer.controls.stopTweens?.();
  const view = viewer.scene.view;
  if (!animate) {
    view.position.copy(position);
    view.lookAt(target);
    viewer.setFOV(fov);
    return;
  }

  const start = view.clone();
  start.position.copy(view.position);
  const end = view.clone();
  end.position.copy(position);
  end.lookAt(target);
  const difference = end.yaw - start.yaw;
  const yaw = Math.atan2(Math.sin(difference), Math.cos(difference));
  const startFov = viewer.getFOV();
  let started;
  const move = time => {
    started ??= time;
    const fraction = Math.min(1, (time - started) / 800);
    const ease = fraction * fraction * (3 - 2 * fraction);
    view.position.lerpVectors(start.position, end.position, ease);
    view.yaw = start.yaw + yaw * ease;
    view.pitch = start.pitch + (end.pitch - start.pitch) * ease;
    view.radius = start.radius + (end.radius - start.radius) * ease;
    viewer.setFOV(startFov + (fov - startFov) * ease);
    if (fraction < 1) cameraFrame = requestAnimationFrame(move);
  };
  cameraFrame = requestAnimationFrame(move);
}

function openExperience(person, page = currentPages.get(person) ?? 0, writeHistory = true) {
  selectedPerson = person;
  hasEntered = true;
  people.forEach(button => {
    if (button.dataset.person === person) button.setAttribute('aria-current', 'true');
    else button.removeAttribute('aria-current');
  });
  const content = peopleContent[person];
  document.querySelector('#person-heading span').textContent = `PUXADOR ${person} - ${content.name.toUpperCase()}`;
  document.querySelector('#person-story').textContent = content.story;
  showSubpage(page, writeHistory);
  const photos = document.querySelector('.photo-column');
  photos.replaceChildren(...content.photos.map((src, index) => {
    const image = document.createElement('img');
    image.src = src;
    image.alt = `Registro ${index + 1} do percurso de ${content.name} na região da 25 de Março`;
    image.width = 1008;
    image.height = 693;
    return image;
  }));
  document.querySelector('.story-panel').scrollTop = 0;
  setInteraction(false);
  setMenu(false);
}

function setHelp(open) {
  navigationHelp.hidden = !open;
  introCopy.hidden = open;
  helpButton.setAttribute('aria-expanded', String(open));
  document.body.classList.toggle('help-open', open);
}

function setMenu(open) {
  menuExpanded = open;
  if (open) setInteraction(false);
  const welcome = !hasEntered;
  if (open || !welcome) setHelp(false);
  document.body.classList.toggle('home-view', welcome);
  document.body.classList.toggle('menu-open', open || welcome);
  document.body.classList.toggle('menu-expanded', open);
  startMenu.hidden = !(open || welcome);
  peopleMenu.hidden = !open;
  homeContent.hidden = !welcome;
  workspace.inert = open || welcome;
  menuButton.setAttribute('aria-expanded', String(open));
  startButton.setAttribute('aria-expanded', String(open && welcome));
  if (open) (document.querySelector('[aria-current="true"]') || firstPerson).focus();
  else (welcome ? startButton : menuButton).focus();
  window.dispatchEvent(new Event('resize'));
}

async function ensureViewer() {
  if (!viewerReady) {
    viewerReady = (async () => {
      // One viewer for all pages; create it only after a configured route is selected.
      three = await import('../vendor/potree-1.8.2/libs/three.js/build/three.module.js');
      viewer = window.viewer = new Potree.Viewer(document.querySelector('#potree_render_area'));
      viewer.setEDLEnabled(false);
      viewer.setFOV(60);
      viewer.setPointBudget(1_000_000);
      viewer.setBackground(null);
      viewer.setDescription('');
      installWheelInput(viewer);
    })();
  }
  return viewerReady;
}

function loadViewer(dataset) {
  const {code, sources} = dataset;
  const existing = clouds.get(code);
  if (existing && !existing.error) return existing.promise;
  const record = {};
  clouds.set(code, record);
  record.promise = (async () => {
    renderRoute();
    try {
      await ensureViewer();
      const transform = displayTransformFor(dataset);
      const pointclouds = await Promise.all(sources.map(async source => {
        let timeout;
        const pointcloud = await Promise.race([
          loadCloudSegment(dataset, source),
          new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error('Tempo de carregamento excedido')), 45000); }),
        ]).finally(() => clearTimeout(timeout));
        pointcloud.name = source.name;
        pointcloud.userData.datasetCode = code;
        const material = pointcloud.material;
        material.size = 0.25;
        material.pointSizeType = Potree.PointSizeType.ADAPTIVE;
        material.shape = Potree.PointShape.CIRCLE;
        material.activeAttributeName = 'rgba';
        // Apply one world-origin rotation to every segment; source coordinates stay intact.
        pointcloud.applyMatrix4(transform);
        pointcloud.visible = false;
        return pointcloud;
      }));
      record.pointclouds = pointclouds;
      record.ready = true;
      for (const pointcloud of pointclouds) viewer.scene.addPointCloud(pointcloud);
      renderRoute();
      // A previous download completing must not replace the current page's camera.
      if (selectedDataset === code && hasEntered) {
        frameSelectedClouds(record);
      }
    } catch (error) {
      console.error(`Não foi possível carregar a nuvem ${code}:`, error);
      record.error = true;
      if (selectedDataset === code) viewerFrame.classList.remove('is-switching-cloud');
      renderRoute();
    }
  })();
  return record.promise;
}

async function loadCloudSegment(dataset, source) {
  if (dataset.rawBase) {
    const segmentPath = source.url.split('/').slice(-2).map(encodeURIComponent).join('/');
    const url = new URL(segmentPath, dataset.rawBase).href;
    const { geometry } = await Potree.OctreeLoader.load(url);
    return new Potree.PointCloudOctree(geometry);
  }

  const response = await fetch(source.url);
  if (!response.ok) throw new Error(`${source.url}: HTTP ${response.status}`);
  const { pointcloud } = await Potree.loadPointCloud(source.url, source.name);
  return pointcloud;
}

people.forEach(button => button.addEventListener('click', () => {
  openExperience(button.dataset.person);
}));
menuButton.addEventListener('click', () => setMenu(!menuExpanded));
startButton.addEventListener('click', () => setMenu(!menuExpanded));
helpButton.addEventListener('click', () => {
  if (menuExpanded) setMenu(false);
  const open = navigationHelp.hidden;
  setHelp(open);
  if (open) navigationHelp.focus();
});
document.querySelector('#home-button').addEventListener('click', () => {
  stopCameraTransition();
  cancelCloudSwitch();
  hasEntered = false;
  if (location.hash) history.pushState(null, '', location.pathname + location.search);
  setInteraction(false);
  setMenu(false);
});
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  if (!navigationHelp.hidden) {
    setHelp(false);
    helpButton.focus();
  } else if (menuExpanded || hasEntered) setMenu(!menuExpanded);
});

function restoreLocation() {
  const match = location.hash.match(/^#puxador-([1-4])\/pagina-([1-9]\d*)$/);
  if (!match) {
    if (!location.hash && hasEntered) {
      stopCameraTransition();
      cancelCloudSwitch();
      hasEntered = false;
      setInteraction(false);
      setMenu(false);
    }
    return;
  }
  const person = match[1];
  const page = Math.min(Number(match[2]) - 1, stages[person].length - 1);
  if (hasEntered && selectedPerson === person) {
    if (currentPages.get(person) !== page) showSubpage(page, false);
    if (menuExpanded) setMenu(false);
  } else openExperience(person, page, false);
}
window.addEventListener('popstate', restoreLocation);
window.addEventListener('hashchange', restoreLocation);
restoreLocation();
