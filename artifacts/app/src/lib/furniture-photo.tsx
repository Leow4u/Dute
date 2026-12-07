import { useEffect, useState } from "react";
import { useAppUser } from "./auth";
import { furnitureCallable } from "./furniture";

const extensions: Record<string, string> = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp"};
const uploaded = new WeakMap<File, Map<string, Promise<string>>>();
export function uploadFurniturePhoto(customer: string, stockId: string, file: File): Promise<string> {
  const byStock = uploaded.get(file) ?? new Map<string, Promise<string>>();
  uploaded.set(file, byStock);
  const key = JSON.stringify([customer,stockId]);
  const existing = byStock.get(key);
  if (existing) return existing;
  const upload = sendPhoto(customer, stockId, file).catch(error => { byStock.delete(key); throw error; });
  byStock.set(key, upload);
  return upload;
}

async function sendPhoto(customer: string, stockId: string, file: File): Promise<string> {
  if (!extensions[file.type] || !file.size || file.size > 3 * 1024 * 1024) {
    throw new Error("Escolha uma foto JPG, PNG ou WebP de até 3 MB.");
  }
  const content = await new Promise<string>((resolve,reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = () => reject(new Error("Não foi possível ler a foto."));
    reader.readAsDataURL(file);
  });
  const result = await furnitureCallable<{path:string}>("uploadFurniturePhoto", {
    customer_code:customer, stock_id:stockId, mime:file.type, content,
  });
  return result.path;
}

export function FurniturePhoto({
  path, alt, className, onUnavailable,
}: {
  path: string;
  alt: string;
  className?: string;
  onUnavailable?: (path: string) => void;
}) {
  const { user } = useAppUser();
  const uid = user?.uid;
  const [loaded, setLoaded] = useState<{ key: string; url: string } | null>(null);
  const key = JSON.stringify([uid, path]);
  useEffect(() => {
    if (!uid || !path) return;
    let mounted = true;
    furnitureCallable<{ content: string; mime: string }>("getFurniturePhoto", {
      customer_code: path.split("/")[1],
      path,
    })
      .then(({ content, mime }) => {
        if (mounted) setLoaded({ key, url: `data:${mime};base64,${content}` });
      })
      .catch(() => {
        if (!mounted) return;
        setLoaded(null);
        onUnavailable?.(path);
      });
    return () => { mounted = false; };
  }, [key, path, uid, onUnavailable]);

  if (loaded?.key !== key) return null;
  return (
    <img src={loaded.url} alt={alt} className={className} onError={() => onUnavailable?.(path)} />
  );
}
