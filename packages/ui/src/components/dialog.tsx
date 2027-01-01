'use client';

import * as React from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { XIcon } from 'lucide-react';

import { CLOSE_CONTROL, cn } from '@repo/ui/lib';
import { useReturnFocus } from '../hooks/use-return-focus';
import { useUiLabels } from './ui-labels';

function Dialog({ ...props }: React.ComponentProps<typeof DialogPrimitive.Root>) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />;
}

function DialogTrigger({ ...props }: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />;
}

function DialogPortal({ ...props }: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />;
}

function DialogClose({ ...props }: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />;
}

function DialogOverlay({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
  return (
    <DialogPrimitive.Overlay
      data-slot="dialog-overlay"
      className={cn(
        'data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed inset-0 z-50 bg-black/50',
        className,
      )}
      {...props}
    />
  );
}

/*
 * A dialog stays on screen while it fades out, with the focus still on the button that closed it. A second
 * Enter in that moment would send the form again, so a closing dialog takes no press and no submit. Only its
 * own: a dialog opened from inside it reaches here too, through React's tree.
 */
function ignoreWhileClosing(event: React.SyntheticEvent<HTMLDivElement>) {
  const content = event.currentTarget;
  if (content.dataset.state !== 'closed' || !content.contains(event.target as Node)) return;
  event.preventDefault();
  event.stopPropagation();
}

/*
 * An Enter still held down from before the dialog opened belongs to the press that opened it, and would
 * answer the dialog, or send its form from a field, before it is read. A textarea keeps its repeats.
 */
function ignoreHeldEnter(event: React.KeyboardEvent<HTMLDivElement>) {
  if (event.key !== 'Enter' || !event.repeat || !(event.target instanceof Element)) return;
  if (event.currentTarget.contains(event.target) && event.target.closest('button, a, input'))
    event.preventDefault();
}

function DialogContent({
  className,
  children,
  showCloseButton = true,
  closeOnClickOutside = true,
  onCloseAutoFocus,
  onClickCapture,
  onSubmitCapture,
  onKeyDownCapture,
  ref,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
  showCloseButton?: boolean;
  closeOnClickOutside?: boolean;
}) {
  const labels = useUiLabels();
  // Focus goes back to whatever opened the dialog — Radix only does that for its own Dialog.Trigger,
  // and nearly every dialog here is controlled. See useReturnFocus.
  const returnFocus = useReturnFocus({ onCloseAutoFocus, ref });

  return (
    <DialogPortal data-slot="dialog-portal">
      {/* No hard-coded z-index — Tailwind `z-50` on both overlay and content
          keeps dialogs above the page, and DOM mount order naturally stacks
          multiple open dialogs (each new portal mounts after the previous,
          so its overlay sits on top of the previous content). */}
      <DialogOverlay />
      <DialogPrimitive.Content
        {...props}
        data-slot="dialog-content"
        className={cn(
          /* max-h + overflow-y keep a tall dialog's footer reachable: without them a form taller
             than the viewport (the expense form is ~860px) pushes Cancel/Save off-screen with no
             way to scroll to them. 90dvh (not vh) so mobile browser chrome is accounted for. */
          'bg-background data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 fixed top-[50%] left-[50%] z-50 grid max-h-[90dvh] w-full max-w-[calc(100%-2rem)] translate-x-[-50%] translate-y-[-50%] gap-4 overflow-y-auto rounded-lg border border-border px-4 py-6 shadow-lg duration-200 focus:outline-none sm:max-w-xl sm:px-6',
          className,
        )}
        onPointerDownOutside={(e) => {
          if (!closeOnClickOutside) {
            e.preventDefault();
          }
          props.onPointerDownOutside?.(e);
        }}
        onInteractOutside={(e) => {
          if (!closeOnClickOutside) {
            e.preventDefault();
          }
          props.onInteractOutside?.(e);
        }}
        onClickCapture={(event) => {
          ignoreWhileClosing(event);
          if (!event.isPropagationStopped()) onClickCapture?.(event);
        }}
        onSubmitCapture={(event) => {
          ignoreWhileClosing(event);
          if (!event.isPropagationStopped()) onSubmitCapture?.(event);
        }}
        onKeyDownCapture={(event) => {
          ignoreHeldEnter(event);
          onKeyDownCapture?.(event);
        }}
        ref={returnFocus.ref}
        onCloseAutoFocus={returnFocus.onCloseAutoFocus}
      >
        {children}
        {/* The `surface` close (lib/close-control): the focus line and the icon's focus-bump on keyboard
            focus, like every other button. Placed so the icon sits where it always has. */}
        {showCloseButton && (
          <DialogPrimitive.Close
            data-slot="dialog-close"
            data-close-kind="surface"
            className={cn(CLOSE_CONTROL.surface.button, 'absolute top-3.5 right-3.5')}
          >
            <XIcon className={CLOSE_CONTROL.surface.icon} />
            <span className="sr-only">{labels.close}</span>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Content>
    </DialogPortal>
  );
}

function DialogHeader({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="dialog-header"
      className={cn('flex flex-col gap-2 text-center sm:text-left pb-4', className)}
      {...props}
    />
  );
}

function DialogFooter({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn('flex flex-col-reverse gap-2 sm:flex-row sm:justify-end', className)}
      {...props}
    />
  );
}

function DialogTitle({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn(
        'text-lg leading-none flex items-center justify-between font-semibold',
        className,
      )}
      {...props}
    />
  );
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn('text-muted-foreground text-sm flex items-center justify-start', className)}
      {...props}
    />
  );
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
};
