import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { IconLink as Link } from "./icon-link";
import { buttonVariants } from "./button-variants";
import { Button } from "./button";

interface TableActionItem {
  label: string;
  icon: ReactNode;
  href?: string;
  onSelect?: () => void;
  variant?: "ghost" | "destructive" | "secondary" | "success";
  disabled?: boolean;
}

interface TableActionMenuProps {
  label: string;
  items: TableActionItem[];
}

const CONTEXT_MENU_OPEN_EVENT = "app-context-menu-open";

export function TableActionMenu({ label, items }: TableActionMenuProps) {
  const anchorRef = useRef<HTMLElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const instanceRef = useRef(Symbol("context-menu"));
  const [position, setPosition] = useState<{ x: number; y: number } | null>(
    null,
  );

  useEffect(() => {
    const row = anchorRef.current?.closest<HTMLElement>("tr, [data-file-row]");
    if (!row) return;
    let holdTimer: ReturnType<typeof setTimeout> | undefined;
    const clearHold = () => {
      if (holdTimer) clearTimeout(holdTimer);
      holdTimer = undefined;
    };
    const openAt = (x: number, y: number) => {
      document.dispatchEvent(
        new CustomEvent(CONTEXT_MENU_OPEN_EVENT, {
          detail: instanceRef.current,
        }),
      );
      setPosition({ x, y });
    };
    const handleContextMenu = (event: MouseEvent) => {
      event.preventDefault();
      openAt(event.clientX, event.clientY);
    };
    let longPressTriggered = false;
    const handlePointerDown = (event: PointerEvent) => {
      if (event.pointerType !== "touch" && event.pointerType !== "pen") return;
      clearHold();
      longPressTriggered = false;
      const { clientX, clientY } = event;
      holdTimer = setTimeout(() => {
        longPressTriggered = true;
        openAt(clientX, clientY);
      }, 550);
    };
    const handlePointerUpCapture = (event: PointerEvent) => {
      if (longPressTriggered) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
      clearHold();
    };
    row.addEventListener("contextmenu", handleContextMenu);
    row.addEventListener("pointerdown", handlePointerDown);
    row.addEventListener("pointerup", handlePointerUpCapture, true);
    row.addEventListener("pointercancel", clearHold);
    row.addEventListener("pointermove", clearHold);
    return () => {
      clearHold();
      row.removeEventListener("contextmenu", handleContextMenu);
      row.removeEventListener("pointerdown", handlePointerDown);
      row.removeEventListener("pointerup", handlePointerUpCapture, true);
      row.removeEventListener("pointercancel", clearHold);
      row.removeEventListener("pointermove", clearHold);
    };
  }, []);

  useEffect(() => {
    const closeOtherMenus = (event: Event) => {
      if ((event as CustomEvent<symbol>).detail !== instanceRef.current) {
        setPosition(null);
      }
    };
    document.addEventListener(CONTEXT_MENU_OPEN_EVENT, closeOtherMenus);
    return () =>
      document.removeEventListener(CONTEXT_MENU_OPEN_EVENT, closeOtherMenus);
  }, []);

  useEffect(() => {
    if (!position) return;
    const dismiss = () => setPosition(null);
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") dismiss();
    };
    window.addEventListener("click", dismiss);
    window.addEventListener("scroll", dismiss, true);
    window.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("click", dismiss);
      window.removeEventListener("scroll", dismiss, true);
      window.removeEventListener("keydown", escape);
    };
  }, [position]);

  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!menu || !position) return;
    const bounds = menu.getBoundingClientRect();
    const left = Math.max(
      8,
      Math.min(position.x, window.innerWidth - bounds.width - 8),
    );
    const top = Math.max(
      8,
      Math.min(position.y, window.innerHeight - bounds.height - 8),
    );
    if (left !== position.x || top !== position.y)
      setPosition({ x: left, y: top });
  }, [position]);

  return (
    <>
      <span
        ref={(node) => {
          anchorRef.current =
            node?.closest<HTMLElement>("tr, [data-file-row]") ?? null;
        }}
        className="hidden"
        aria-hidden="true"
      />
      {position &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            aria-label={label}
            onContextMenu={(event) => event.preventDefault()}
            className="fixed z-120 w-fit min-w-0 max-w-[calc(100vw-1rem)] rounded-xl border border-border bg-card p-2 shadow-xl outline-none"
            style={{
              left: position.x,
              top: position.y,
            }}
          >
            {items.map((item) =>
              item.href ? (
                <Link
                  key={item.label}
                  href={item.href}
                  role="menuitem"
                  className={`${buttonVariants({
                    variant: item.variant ?? "ghost",
                    size: "menu",
                  })} w-max min-w-full max-w-full`}
                >
                  {item.icon}
                  {item.label}
                </Link>
              ) : (
                <Button
                  key={item.label}
                  type="button"
                  role="menuitem"
                  disabled={item.disabled}
                  variant={item.variant ?? "ghost"}
                  size="menu"
                  className="w-max min-w-full max-w-full"
                  onClick={() => {
                    setPosition(null);
                    item.onSelect?.();
                  }}
                >
                  {item.icon}
                  {item.label}
                </Button>
              ),
            )}
          </div>,
          document.body,
        )}
    </>
  );
}
