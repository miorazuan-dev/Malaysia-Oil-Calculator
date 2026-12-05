import { Component, computed, signal } from '@angular/core';

// Harga runcit mingguan daripada API terbuka data.gov.my (tiada kunci API diperlukan).
const API_URL = 'https://api.data.gov.my/data-catalogue/?id=fuelprice&sort=-date&limit=4';

type Mode = 'rm' | 'liter' | 'jarak';

interface Fuel {
  key: string; // nama medan dalam API
  label: string;
  group: string;
  price: number; // RM seliter
  subsidised: boolean;
}

// Harga sandaran (minggu 3 Dis 2026) jika API tidak dapat dicapai.
const FALLBACK_DATE = '2026-12-03';
const FUELS: Fuel[] = [
  { key: 'ron95_budi95', label: 'RON95 – BUDI95 (subsidi)', group: 'RON95', price: 1.99, subsidised: true },
  { key: 'ron95', label: 'RON95 – tanpa subsidi', group: 'RON95', price: 3.42, subsidised: false },
  { key: 'ron95_skps', label: 'RON95 – SKPS', group: 'RON95', price: 2.05, subsidised: true },
  { key: 'ron97', label: 'RON97', group: 'RON97', price: 3.65, subsidised: false },
  { key: 'diesel', label: 'Diesel – Semenanjung', group: 'Diesel', price: 4.42, subsidised: false },
  { key: 'diesel_eastmsia', label: 'Diesel – Sabah, Sarawak & Labuan', group: 'Diesel', price: 4.42, subsidised: false },
  { key: 'diesel_budi', label: 'Diesel – BUDI (subsidi)', group: 'Diesel', price: 2.1, subsidised: true },
  { key: 'diesel_skds', label: 'Diesel – SKDS', group: 'Diesel', price: 2.15, subsidised: true },
];

@Component({
  selector: 'app-root',
  styleUrl: './app.css',
  templateUrl: './app.html',
})
export class App {
  protected readonly fuels = signal<Fuel[]>(FUELS);
  protected readonly groups = ['RON95', 'RON97', 'Diesel'];
  protected readonly priceDate = signal(FALLBACK_DATE);
  protected readonly status = signal<'loading' | 'live' | 'fallback'>('loading');

  protected readonly fuelKey = signal('ron95_budi95');
  protected readonly mode = signal<Mode>('rm');
  protected readonly amount = signal<number | null>(50); // RM, liter atau km mengikut mod
  protected readonly kmPerLiter = signal<number | null>(15);

  protected readonly modes: { id: Mode; label: string; unit: string; hint: string }[] = [
    { id: 'rm', label: 'Ikut RM', unit: 'RM', hint: 'Jumlah wang yang diisi' },
    { id: 'liter', label: 'Ikut liter', unit: 'liter', hint: 'Jumlah liter yang nak diisi' },
    { id: 'jarak', label: 'Ikut jarak', unit: 'km', hint: 'Jarak perjalanan' },
  ];
  protected readonly currentMode = computed(() => this.modes.find((m) => m.id === this.mode())!);

  /** Harga seliter minyak yang dipilih; sentiasa mengikut harga rasmi, tidak boleh diubah. */
  protected readonly price = computed(
    () => this.fuels().find((f) => f.key === this.fuelKey())!.price,
  );

  /** Keputusan kiraan, atau null jika input belum lengkap. */
  protected readonly result = computed(() => {
    const price = this.price();
    const amount = this.amount();
    const kmpl = this.kmPerLiter();
    if (!(price > 0) || amount === null || !(amount > 0)) return null;

    let liters: number;
    if (this.mode() === 'rm') liters = amount / price;
    else if (this.mode() === 'liter') liters = amount;
    else {
      if (kmpl === null || !(kmpl > 0)) return null;
      liters = amount / kmpl;
    }
    const cost = liters * price;
    const distance = kmpl !== null && kmpl > 0 ? liters * kmpl : null;
    const costPerKm = kmpl !== null && kmpl > 0 ? price / kmpl : null;
    return { liters, cost, distance, costPerKm };
  });

  /**
   * Perbandingan jumlah kos bagi liter yang sama: tanpa subsidi lawan setiap harga subsidi
   * dalam kumpulan minyak yang dipilih. Null jika tiada kiraan atau tiada harga subsidi (RON97).
   */
  protected readonly comparison = computed(() => {
    const r = this.result();
    if (!r) return null;
    const selected = this.fuels().find((f) => f.key === this.fuelKey())!;
    const inGroup = this.fuels().filter((f) => f.group === selected.group);
    const subsidised = inGroup.filter((f) => f.subsidised);
    if (subsidised.length === 0) return { liters: r.liters, group: selected.group, rows: [] };

    const priceOf = (f: Fuel) => f.price;
    const base = !selected.subsidised ? selected : inGroup.find((f) => !f.subsidised)!;
    const baseTotal = r.liters * priceOf(base);
    const rows = [base, ...subsidised].map((f) => {
      const total = r.liters * priceOf(f);
      return {
        key: f.key,
        label: f.label,
        price: priceOf(f),
        total,
        saving: f.subsidised ? baseTotal - total : null,
        selected: f.key === selected.key,
      };
    });
    return { liters: r.liters, group: selected.group, rows };
  });

  constructor() {
    this.loadPrices();
  }

  protected fuelsIn(group: string): Fuel[] {
    return this.fuels().filter((f) => f.group === group);
  }

  protected selectFuel(key: string): void {
    this.fuelKey.set(key);
  }

  protected setMode(mode: Mode): void {
    this.mode.set(mode);
    this.amount.set(mode === 'rm' ? 50 : mode === 'liter' ? 20 : 100);
  }

  /** Tukar nilai kotak input kepada nombor; kosong atau tidak sah menjadi null. */
  protected num(event: Event): number | null {
    const value = (event.target as HTMLInputElement).valueAsNumber;
    return Number.isFinite(value) ? value : null;
  }

  protected formatDate(iso: string): string {
    return new Date(iso + 'T00:00:00').toLocaleDateString('ms-MY', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
  }

  private async loadPrices(): Promise<void> {
    try {
      const res = await fetch(API_URL);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const rows: Record<string, unknown>[] = await res.json();
      // API memulangkan baris "level" (harga) dan "change_weekly" (perubahan); ambil harga terkini.
      const latest = rows.find((r) => r['series_type'] === 'level');
      if (!latest) throw new Error('Tiada baris harga');

      this.fuels.update((list) =>
        list.map((f) => {
          const p = Number(latest[f.key]);
          return p > 0 ? { ...f, price: p } : f;
        }),
      );
      this.priceDate.set(String(latest['date']));
      this.status.set('live');
    } catch {
      this.status.set('fallback');
    }
  }
}
