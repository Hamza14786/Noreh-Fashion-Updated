'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ProductCard } from '@/components/product/product-card';
import { Button } from '@/components/ui/button';
import type { Product } from '@/lib/types';

export function CollectionProducts({ slug, initialProducts }: { slug: string; initialProducts: Product[] }) {
  const [products, setProducts] = useState(initialProducts);

  useEffect(() => {
    fetch('/api/products')
      .then((response) => response.ok ? response.json() : null)
      .then((items: Product[] | null) => {
        if (Array.isArray(items)) setProducts(items.filter((product) => product.collection === slug));
      })
      .catch(() => {});
  }, [slug]);

  return products.length > 0 ? (
    <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4 md:gap-6">
      {products.map((product) => <ProductCard key={product.id} product={product} />)}
    </div>
  ) : (
    <div className="py-20 text-center">
      <p className="font-display text-2xl mb-2">No products in this collection yet</p>
      <p className="text-sm text-muted-foreground mb-6">Check back soon for new arrivals.</p>
      <Button asChild><Link href="/shop">Browse All Products</Link></Button>
    </div>
  );
}
