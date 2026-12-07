import type { Metadata } from "next";
import "./styles.css";

export const metadata: Metadata = {
  title: "NetCar 8B | Portillo Sur",
  description: "Panel interno de actualización del reporte de ventas.",
};

export default function Layout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="es-CL"><body>{children}</body></html>;
}
