"use client";
import Image from "@/components/asset-image";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "./ui/dialog";
export function ProofGallery({
  proofs,
}: {
  proofs: { id: string; imageUrl: string; caption: string }[];
}) {
  return (
    <div className="proof-grid">
      {proofs.map((p) => (
        <Dialog key={p.id}>
          <DialogTrigger asChild>
            <button className="panel proof-tile">
              <div className="proof-image">
                <Image
                  src={p.imageUrl}
                  alt={p.caption}
                  fill
                  sizes="(max-width: 600px) 90vw, 30vw"
                />
              </div>
              <p>{p.caption}</p>
            </button>
          </DialogTrigger>
          <DialogContent>
            <DialogTitle>{p.caption}</DialogTitle>
            <Image
              className="proof-full"
              src={p.imageUrl}
              alt={p.caption}
              width={1200}
              height={1200}
            />
          </DialogContent>
        </Dialog>
      ))}
    </div>
  );
}
