import { $, el } from './ui.js';
import { createWallpaperService, wallpaperOrigins, randomWallpaper } from './wallpaper-data.js';
import { compressImage } from './background-image.js';

export class WallpaperUI {
  constructor(getDocument, mutate) {
    this.getDocument = getDocument;
    this.mutate = mutate;
    this.dialog = $('#wallpaper-dialog');
    this.grid = $('#wallpaper-grid');
    this.status = $('#wallpaper-status');
    this.source = 'bing';
    this.items = [];
    this.task = null;
    this.service = createWallpaperService({
      hasPermission: origin => chrome.permissions.contains({origins:[origin]}),
    });
    this.dialog.addEventListener('close', () => {
      if (this.dialog.open) return;
      this.task?.controller.abort();
      this.task = null;
      this.controls();
    });
    this.dialog.addEventListener('click', event => {
      const source = event.target.closest('[data-wallpaper-source]');
      const item = event.target.closest('[data-wallpaper-id]');
      if (source) void this.load(source.dataset.wallpaperSource);
      if (item) void this.apply(this.items.find(value => value.id === item.dataset.wallpaperId));
    });
    $('#wallpaper-refresh').addEventListener('click', () => void this.load(this.source));
    $('#wallpaper-random').addEventListener('click', () => {
      const settings = this.getDocument().settings;
      const current = settings.background === 'custom' ? settings.backgroundAttribution?.id : null;
      const item = randomWallpaper(this.items, current);
      if (item) void this.apply(item);
      else this.message('当前图源没有其他图片，可以切换图源。');
    });
  }

  open() {
    $('#settings-dialog').close();
    if (!this.dialog.open) {
      this.task?.controller.abort();
      this.task = null;
      this.dialog.showModal();
    }
    void this.load(this.source);
  }

  message(text, error = false) {
    this.status.textContent = text;
    this.status.classList.toggle('is-error', error);
  }

  controls() {
    const busy = !!this.task;
    this.grid.setAttribute('aria-busy', String(busy));
    this.dialog.querySelectorAll('[data-wallpaper-source], [data-wallpaper-id], #wallpaper-refresh')
      .forEach(button => { button.disabled = busy; });
    $('#wallpaper-random').disabled = busy || !this.items.length;
  }

  start() {
    this.task?.controller.abort();
    const task = {controller: new AbortController()};
    this.task = task;
    this.controls();
    return task;
  }

  active(task) { return this.task === task && this.dialog.open && !task.controller.signal.aborted; }

  finish(task) {
    if (this.task !== task) return;
    this.task = null;
    this.controls();
  }

  async load(source) {
    if (this.task) return;
    // 直接在点击调用链中申请权限，Chrome 才能关联用户手势。
    const permission = chrome.permissions.request({origins:wallpaperOrigins(source)});
    this.source = source;
    this.items = [];
    this.grid.replaceChildren();
    this.dialog.querySelectorAll('[data-wallpaper-source]').forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.wallpaperSource === source));
    });
    const task = this.start();
    this.message('正在加载壁纸…');
    try {
      if (!await permission) throw new Error('未获得图源访问权限，点击图源按钮可重新授权。');
      if (!this.active(task)) return;
      const items = await this.service.list(source, task.controller.signal);
      if (!this.active(task)) return;
      this.items = items;
      this.renderCards();
      this.message(`${items.length} 张壁纸 · 点击图片即可应用`);
    } catch (error) {
      if (this.active(task)) this.message(error.message, true);
    } finally { this.finish(task); }
  }

  renderCards() {
    this.grid.replaceChildren(...this.items.map(item => {
      const card = el('article', 'online-wallpaper-card');
      const button = el('button', 'online-wallpaper-preview');
      button.type = 'button';
      button.dataset.wallpaperId = item.id;
      button.setAttribute('aria-label', `应用壁纸：${item.title}`);
      const img = el('img');
      img.src = item.thumbnail;
      img.alt = item.title;
      img.loading = 'lazy';
      img.referrerPolicy = 'no-referrer';
      img.addEventListener('error', () => {
        img.hidden = true;
        button.classList.add('preview-unavailable');
        button.title = '预览暂不可用，可点击尝试应用';
      });
      button.append(img, el('span', 'wallpaper-selection', '✓ 已应用'));
      const info = el('div', 'online-wallpaper-info');
      info.append(el('h3', '', item.title));
      const source = el('a', 'wallpaper-source-link', item.credit);
      source.href = item.url;
      source.target = '_blank';
      source.rel = 'noopener noreferrer';
      source.title = '查看图片来源';
      info.append(source);
      card.append(button, info);
      return card;
    }));
    this.update();
    this.controls();
  }

  update() {
    const settings = this.getDocument()?.settings;
    if (!settings) return;
    const attribution = settings.background === 'custom' ? settings.backgroundAttribution : null;
    this.dialog.querySelectorAll('[data-wallpaper-id]').forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.wallpaperId === attribution?.id));
    });
    const current = $('#wallpaper-current-source');
    current.hidden = !attribution;
    current.textContent = attribution ? `当前壁纸：${attribution.title} · ${attribution.credit}` : '';
    if (attribution) current.href = attribution.url;
  }

  async apply(item) {
    if (!item || this.task) return;
    const task = this.start();
    this.message(`正在下载「${item.title}」…`);
    try {
      const blob = await this.service.download(item, task.controller.signal);
      if (!this.active(task)) return;
      const customBackground = await compressImage(blob);
      if (!this.active(task)) return;
      this.message('正在保存壁纸…');
      const {id, title, credit, url} = item;
      await this.mutate({type:'settings',value:{background:'custom',customBackground,backgroundAttribution:{id,title,credit,url}}});
      if (this.active(task)) this.message('壁纸已应用 · 已保存到本地，可离线显示');
    } catch (error) {
      if (this.active(task)) this.message(`${error.message}，当前背景已保留。`, true);
    } finally { this.finish(task); }
  }
}
