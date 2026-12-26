import { DesignSlot } from '@/designs/design-slot';

interface AuthLayoutProps {
  children: React.ReactNode;
}

export default function AuthLayout({ children }: AuthLayoutProps) {
  return (
    <DesignSlot name="authFrame" content={children}>
      <main className="flex w-full min-h-screen items-center justify-center px-4">{children}</main>
    </DesignSlot>
  );
}
