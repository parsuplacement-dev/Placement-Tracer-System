"use client";

import { forwardRef, useRef, useState, type AnchorHTMLAttributes } from "react";
import { Link as RouterLink, useInRouterContext } from "react-router-dom";

import { IconInteractionProvider } from "@/components/ui/icon-interaction";

type IconLinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & {
  href: string;
};

export const IconLink = forwardRef<HTMLAnchorElement, IconLinkProps>(
  function IconLink(
    {
      href,
      onPointerEnter,
      onPointerLeave,
      onPointerDown,
      onPointerUp,
      onPointerCancel,
      onFocus,
      onBlur,
      ...props
    },
    ref,
  ) {
    const inRouter = useInRouterContext();
    const [iconInteractionActive, setIconInteractionActive] = useState(false);
    const touchStopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
      null,
    );

    function clearTouchStopTimer() {
      if (touchStopTimerRef.current) clearTimeout(touchStopTimerRef.current);
      touchStopTimerRef.current = null;
    }

    const pointerHandlers = {
      onPointerEnter: (event: React.PointerEvent<HTMLAnchorElement>) => {
        setIconInteractionActive(true);
        onPointerEnter?.(event);
      },
      onPointerLeave: (event: React.PointerEvent<HTMLAnchorElement>) => {
        if (event.pointerType === "mouse") setIconInteractionActive(false);
        onPointerLeave?.(event);
      },
      onPointerDown: (event: React.PointerEvent<HTMLAnchorElement>) => {
        clearTouchStopTimer();
        setIconInteractionActive(true);
        onPointerDown?.(event);
      },
      onPointerUp: (event: React.PointerEvent<HTMLAnchorElement>) => {
        if (event.pointerType !== "mouse") {
          clearTouchStopTimer();
          touchStopTimerRef.current = setTimeout(
            () => setIconInteractionActive(false),
            350,
          );
        }
        onPointerUp?.(event);
      },
      onPointerCancel: (event: React.PointerEvent<HTMLAnchorElement>) => {
        clearTouchStopTimer();
        setIconInteractionActive(false);
        onPointerCancel?.(event);
      },
      onFocus: (event: React.FocusEvent<HTMLAnchorElement>) => {
        setIconInteractionActive(true);
        onFocus?.(event);
      },
      onBlur: (event: React.FocusEvent<HTMLAnchorElement>) => {
        setIconInteractionActive(false);
        onBlur?.(event);
      },
    };

    return (
      <IconInteractionProvider active={iconInteractionActive}>
        {inRouter ? (
          <RouterLink ref={ref} to={href} {...props} {...pointerHandlers} />
        ) : (
          <a ref={ref} href={href} {...props} {...pointerHandlers} />
        )}
      </IconInteractionProvider>
    );
  },
);
