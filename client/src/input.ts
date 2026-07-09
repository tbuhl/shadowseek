export interface KeysState {
  up: boolean;
  down: boolean;
  left: boolean;
  right: boolean;
}

/**
 * Keyboard + mouse input. Kept deliberately framework-free and event-driven so
 * touch controls can be added later without touching game code.
 */
export class InputManager {
  keys: KeysState = { up: false, down: false, left: false, right: false };
  /** Mouse position in CSS pixels relative to the attached element. */
  mouse = { x: 0, y: 0 };
  onAbility: (() => void) | null = null;
  onTag: (() => void) | null = null;

  private el: HTMLElement | null = null;

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (e.code === 'Space') {
      e.preventDefault();
      if (!e.repeat) this.onAbility?.();
      return;
    }
    if (this.applyKey(e.code, true)) e.preventDefault();
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.applyKey(e.code, false);
  };

  private handleBlur = (): void => {
    this.keys = { up: false, down: false, left: false, right: false };
  };

  private handleMouseMove = (e: MouseEvent): void => {
    if (!this.el) return;
    const r = this.el.getBoundingClientRect();
    this.mouse.x = e.clientX - r.left;
    this.mouse.y = e.clientY - r.top;
  };

  private handleMouseDown = (e: MouseEvent): void => {
    if (e.button === 0) this.onTag?.();
  };

  private handleContextMenu = (e: Event): void => e.preventDefault();

  attach(el: HTMLElement): void {
    this.el = el;
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
    el.addEventListener('mousemove', this.handleMouseMove);
    el.addEventListener('mousedown', this.handleMouseDown);
    el.addEventListener('contextmenu', this.handleContextMenu);
  }

  detach(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
    if (this.el) {
      this.el.removeEventListener('mousemove', this.handleMouseMove);
      this.el.removeEventListener('mousedown', this.handleMouseDown);
      this.el.removeEventListener('contextmenu', this.handleContextMenu);
      this.el = null;
    }
  }

  private applyKey(code: string, down: boolean): boolean {
    switch (code) {
      case 'KeyW':
      case 'ArrowUp':
        this.keys.up = down;
        return true;
      case 'KeyS':
      case 'ArrowDown':
        this.keys.down = down;
        return true;
      case 'KeyA':
      case 'ArrowLeft':
        this.keys.left = down;
        return true;
      case 'KeyD':
      case 'ArrowRight':
        this.keys.right = down;
        return true;
      default:
        return false;
    }
  }
}
