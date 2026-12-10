import { cn } from "@/lib/utils";

interface TypographyH4Props {
  text: string;
  additionalClasses?: string;
}

export function TypographyH4({ text, additionalClasses }: TypographyH4Props) {
  return <h4 className={cn("scroll-m-20 text-md xs:text-xl font-semibold tracking-tight inline-block", additionalClasses)}>{text}</h4>;
}
