import { CircleX } from "lucide-react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { cn } from "@/lib/utils";

export function ErrorAlert({
  message,
  className,
}: {
  message: string;
  className?: string;
}) {
  return (
    <Alert
      variant="destructive"
      className={cn("rounded-lg px-3 py-2", className)}
    >
      <CircleX />
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  );
}
