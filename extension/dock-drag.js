export class DockDrag {
  constructor(dock, onPin, onError, onMove, getCategory) {
    this.dock = dock;
    this.session = null;
    this.hint = document.createElement("div");
    this.hint.className = "dock-drag-hint";
    this.hint.setAttribute("role", "status");
    this.hint.hidden = true;
    document.body.append(this.hint);
    document.addEventListener("dragstart", (event) => {
      const source = event.target.closest('[draggable="true"][data-layout-id]');
      if (
        !source ||
        !event.dataTransfer ||
        this.blocked()
      )
        return;
      this.clear();
      const image = source.querySelector(".site-icon");
      this.session = {
        id: source.dataset.layoutId,
        collection: source.dataset.layoutCollection,
        source,
        fromDock: dock.contains(source),
        imageWidth: image?.offsetWidth ?? 0,
        imageHeight: image?.offsetHeight ?? 0,
      };
      event.dataTransfer.setData(
        "application/x-worktab-shortcut",
        this.session.id,
      );
      // 不设置网站 URL，避免拖放时意外打开网址。
      event.dataTransfer.clearData("text/uri-list");
      event.dataTransfer.clearData("text/plain");
      event.dataTransfer.effectAllowed = "copyMove";
      if (image)
        event.dataTransfer.setDragImage(
          image,
          image.offsetWidth / 2,
          image.offsetHeight / 2,
        );
      source.classList.add("shortcut-dragging");
      dock.classList.add("drag-active");
      this.hint.hidden = false;
      this.feedback(dock.contains(source));
    });
    document.addEventListener("dragover", (event) => {
      if (!this.session) return;
      event.preventDefault();
      const target = this.target(event);
      const inside = target.kind === "dock";
      if (event.dataTransfer) {
        let effect = "none";
        if (this.session.fromDock) effect = "move";
        else if (inside) effect = "copy";
        else if (["grid", "category", "join-folder", "create-folder", "member-grid", "leave-folder"].includes(target.kind)) effect = "move";
        event.dataTransfer.dropEffect = effect;
      }
      this.feedback(inside, target);
    });
    document.addEventListener("drop", (event) => {
      if (!this.session) return;
      event.preventDefault();
      const { id, collection, fromDock } = this.session;
      const target = this.target(event);
      const inside = target.kind === "dock";
      this.clear();
      if (this.blocked()) return;
      if (inside && fromDock) return;
      if (inside || fromDock) {
        Promise.resolve()
          .then(() => onPin(id, inside, collection))
          .catch(onError);
      } else if (onMove && ["join-folder", "create-folder", "leave-folder"].includes(target.kind)) {
        let operation;
        if (target.kind === "create-folder") operation = { type: "create-folder", id, targetId: target.item.dataset.layoutItem };
        else operation = { type: "set-folder", id, folderId: target.kind === "leave-folder" ? "" : target.item.dataset.layoutItem };
        Promise.resolve().then(() => onMove(operation)).catch(onError);
      } else if (onMove && ["grid", "category", "member-grid"].includes(target.kind)) {
        const operation = { type: "move-item", id, collection };
        if (target.kind === "category") {
          operation.categoryId = target.node.dataset.id;
          if (collection === "shortcuts") operation.type = "add-category-membership";
        }
        else {
          const active = getCategory();
          if (target.kind === "grid") operation.viewCategory = active;
          if (target.item)
            operation.target = {
              id: target.item.dataset.layoutItem,
              collection: target.item.dataset.layoutCollection,
            };
          operation.after = target.after;
        }
        Promise.resolve()
          .then(() => onMove(operation))
          .catch(onError);
      }
    });
    document.addEventListener("dragend", () => this.clear());
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") this.clear();
    });
    window.addEventListener("blur", () => this.clear());
  }

  target(event) {
    if (this.dock.contains(event.target) || event.target.closest("#folder-pin-zone"))
      return { kind: "dock", node: this.dock };
    if (event.target.closest("#folder-exit-zone")) return { kind: "leave-folder", node: document.querySelector("#folder-exit-zone") };
    const category = event.target.closest(
      '#categories [data-action="category"]',
    );
    if (category)
      return { kind: "category", node: category };
    const grid = event.target.closest("#shortcuts, #folder-content");
    if (grid) {
      const item = event.target.closest("[data-layout-item]");
      const rect = item?.getBoundingClientRect();
      const collection = item?.dataset.layoutCollection;
      const center = rect && event.clientX >= rect.left + rect.width * 0.28 && event.clientX <= rect.right - rect.width * 0.28;
      const overlap = item && this.overlapsIcon(event, item, rect);
      if (grid.id === "shortcuts" && (center || overlap) && this.session.collection === "shortcuts" && !this.session.fromDock && item.dataset.layoutItem !== this.session.id) {
        if (collection === "folders") return { kind: "join-folder", node: item, item };
        if (collection === "shortcuts") return { kind: "create-folder", node: item, item };
      }
      return {
        kind: grid.id === "folder-content" ? "member-grid" : "grid",
        node: item ?? grid,
        item,
        after: rect ? event.clientX >= rect.left + rect.width / 2 : true,
      };
    }
    return { kind: "outside" };
  }

  overlapsIcon(event, item, rect) {
    // 最外侧留给排序，其余区域按居中的拖动图标与目标图标的重叠面积判断。
    if (event.clientX < rect.left + rect.width * 0.12 || event.clientX > rect.right - rect.width * 0.12) return false;
    const visual = item.querySelector(".folder-preview, .site-icon");
    const target = visual?.getBoundingClientRect();
    const { imageWidth: width, imageHeight: height } = this.session;
    if (!target || !width || !height) return false;
    const overlapWidth = Math.max(0, Math.min(target.right, event.clientX + width / 2) - Math.max(target.left, event.clientX - width / 2));
    const overlapHeight = Math.max(0, Math.min(target.bottom, event.clientY + height / 2) - Math.max(target.top, event.clientY - height / 2));
    return overlapWidth * overlapHeight >= Math.min(width * height, target.width * target.height) * 0.12;
  }

  feedback(inside, target) {
    const removing = this.session.fromDock && !inside;
    this.dock.classList.toggle("drag-over", inside);
    this.dock.classList.toggle("drag-remove", removing);
    let text = "拖入 Dock 添加快捷方式";
    if (inside)
      text = this.session.fromDock ? "松开放回 Dock" : "松开添加到 Dock";
    else if (removing) text = "松开移出 Dock，原条目仍保留";
    else if (target?.kind === "category") text = this.session.collection === "shortcuts" ? "松开加入此分类，保留原分类" : "松开移到此分类";
    else if (target?.kind === "join-folder") text = "松开加入此分组";
    else if (target?.kind === "create-folder") text = "松开创建分组";
    else if (target?.kind === "leave-folder") text = "松开移出分组，网站仍保留";
    else if (["grid", "member-grid"].includes(target?.kind))
      text = target.after ? "松开插入到后面" : "松开插入到前面";
    this.dropNode?.classList.remove("layout-drop-target", "folder-drop-target");
    this.dropNode = target?.kind !== "dock" ? target?.node : null;
    this.dropNode?.classList.add("layout-drop-target");
    if (["create-folder", "join-folder"].includes(target?.kind))
      this.dropNode?.classList.add("folder-drop-target");
    if (this.hint.textContent !== text) this.hint.textContent = text;
  }

  clear() {
    this.dropNode?.classList.remove("layout-drop-target", "folder-drop-target");
    this.dropNode = null;
    this.session?.source.classList.remove("shortcut-dragging");
    this.session = null;
    this.dock.classList.remove("drag-active", "drag-over", "drag-remove");
    this.hint.hidden = true;
  }

  blocked() {
    return [...document.querySelectorAll("dialog[open]")].some((dialog) => dialog.id !== "folder-view-dialog");
  }
}
