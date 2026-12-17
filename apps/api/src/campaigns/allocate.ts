/**
 * Divide `total` destinatários entre números (D-24): partes iguais, e quem tem teto menor que a
 * parte fica no teto e o resto vai para os outros. Devolve null se a soma dos tetos não cobre o
 * total. A ordem do resultado é a das entradas.
 */
export function allocate(total: number, caps: (number | null)[]): number[] | null {
  const out = caps.map(() => 0);
  let left = total;
  let open = caps.map((_, i) => i);
  while (left > 0 && open.length) {
    const share = Math.floor(left / open.length);
    const extra = left % open.length;
    const next: number[] = [];
    let given = 0;
    open.forEach((i, k) => {
      const want = share + (k < extra ? 1 : 0);
      const room =
        caps[i] === null ? Number.POSITIVE_INFINITY : (caps[i] as number) - (out[i] as number);
      const take = Math.min(want, room);
      out[i] = (out[i] as number) + take;
      given += take;
      if (take === want && room > take) next.push(i);
    });
    left -= given;
    if (given === 0) break;
    open = next;
  }
  return left > 0 ? null : out;
}
