import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  Crosshair,
  MapPin,
  Minus,
  Plus,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';

interface BoriPlace {
  id: string;
  name: string;
  category: string;
  lat: number;
  lng: number;
  description: string;
}

const BORI_CENTER: [number, number] = [4.6728, 7.3703];
const BORI_DEFAULT_ZOOM = 15;

// Strict bounding box covering Bori town & Kenpoly campus area (Khana LGA, Rivers State)
const BORI_BOUNDS_COORDS = {
  south: 4.652,
  west: 7.336,
  north: 4.694,
  east: 7.394,
};

const VERIFIED_BORI_PLACES: BoriPlace[] = [
  {
    id: 'kenpoly-main',
    name: 'Kenule Beeson Saro-Wiwa Polytechnic (Kenpoly)',
    category: 'Campus',
    lat: 4.66917,
    lng: 7.37056,
    description: 'Kenpoly main academic zone in Bori, Rivers State.',
  },
  {
    id: 'bori-center',
    name: 'Bori Town Center',
    category: 'Town Center',
    lat: 4.67472,
    lng: 7.36556,
    description: 'Central Bori urban core and headquarters of Khana LGA.',
  },
  {
    id: 'bori-market',
    name: 'Bori Main Market',
    category: 'Market',
    lat: 4.672,
    lng: 7.371,
    description: 'Primary commercial market hub in Bori town.',
  },
  {
    id: 'zonal-hospital-bori',
    name: 'Zonal Hospital Bori (General Hospital)',
    category: 'Hospital',
    lat: 4.67302,
    lng: 7.37651,
    description: 'Hospital Road, Bori, Rivers State.',
  },
  {
    id: 'khana-secretariat',
    name: 'Khana Local Government Secretariat',
    category: 'Government',
    lat: 4.67,
    lng: 7.365,
    description: 'Administrative headquarters for Khana Local Government Area.',
  },
  {
    id: 'kenpoly-west-corridor',
    name: 'Kenpoly West / Yeghe-Bori Corridor',
    category: 'Campus',
    lat: 4.67172,
    lng: 7.34398,
    description: 'Western polytechnic campus corridor approaching Bori.',
  },
];

function isInsideBori(lat: number, lng: number): boolean {
  return (
    lat >= BORI_BOUNDS_COORDS.south &&
    lat <= BORI_BOUNDS_COORDS.north &&
    lng >= BORI_BOUNDS_COORDS.west &&
    lng <= BORI_BOUNDS_COORDS.east
  );
}

function createPurpleMarkerIcon(selected: boolean): L.DivIcon {
  const size = selected ? 34 : 28;
  const fill = selected ? '#4C1D95' : '#6D28D9';
  return L.divIcon({
    className: '',
    iconSize: [size, size],
    iconAnchor: [size / 2, size],
    html: `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" style="display:block;filter:drop-shadow(0 2px 4px rgba(0,0,0,0.3));">
      <path d="M12 2C7.58 2 4 5.58 4 10C4 15.25 12 22 12 22C12 22 20 15.25 20 10C20 5.58 16.42 2 12 2Z" fill="${fill}" stroke="#FFFFFF" stroke-width="2"/>
      <circle cx="12" cy="10" r="3" fill="#FFFFFF"/>
    </svg>`,
  });
}

function createUserLocationIcon(): L.DivIcon {
  return L.divIcon({
    className: '',
    iconSize: [20, 20],
    iconAnchor: [10, 10],
    html: `<div style="width:20px;height:20px;border-radius:9999px;background:#6D28D9;border:3px solid #FFFFFF;box-shadow:0 0 0 4px rgba(109,40,217,0.28);"></div>`,
  });
}

export function BoriMapPage() {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);
  const userLocationLayerRef = useRef<L.LayerGroup | null>(null);

  const [selectedPlace, setSelectedPlace] = useState<BoriPlace>(VERIFIED_BORI_PLACES[0]);
  const [searchQuery, setSearchQuery] = useState('');
  const [osmResults, setOsmResults] = useState<BoriPlace[]>([]);
  const [searchingOsm, setSearchingOsm] = useState(false);
  const [locationNotice, setLocationNotice] = useState('');
  const [locating, setLocating] = useState(false);

  const localFilteredPlaces = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return VERIFIED_BORI_PLACES;
    return VERIFIED_BORI_PLACES.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q),
    );
  }, [searchQuery]);

  const displayedSearchPlaces = useMemo(() => {
    if (!searchQuery.trim()) return [];
    const seen = new Set(localFilteredPlaces.map((p) => p.name.toLowerCase()));
    const combined = [...localFilteredPlaces];
    for (const r of osmResults) {
      if (!seen.has(r.name.toLowerCase())) {
        seen.add(r.name.toLowerCase());
        combined.push(r);
      }
    }
    return combined;
  }, [searchQuery, localFilteredPlaces, osmResults]);

  // Initialize Leaflet Map strictly locked to Bori, Rivers State
  useEffect(() => {
    if (!mapContainerRef.current || mapInstanceRef.current) return;

    const bounds = L.latLngBounds(
      [BORI_BOUNDS_COORDS.south, BORI_BOUNDS_COORDS.west],
      [BORI_BOUNDS_COORDS.north, BORI_BOUNDS_COORDS.east],
    );

    const map = L.map(mapContainerRef.current, {
      center: BORI_CENTER,
      zoom: BORI_DEFAULT_ZOOM,
      minZoom: 14,
      maxZoom: 19,
      maxBounds: bounds,
      maxBoundsViscosity: 1.0,
      zoomControl: false,
      attributionControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    const markersLayer = L.layerGroup().addTo(map);
    const userLocationLayer = L.layerGroup().addTo(map);

    mapInstanceRef.current = map;
    markersLayerRef.current = markersLayer;
    userLocationLayerRef.current = userLocationLayer;

    return () => {
      map.remove();
      mapInstanceRef.current = null;
      markersLayerRef.current = null;
      userLocationLayerRef.current = null;
    };
  }, []);

  // Render Bori pins whenever selectedPlace or osmResults change
  useEffect(() => {
    const layer = markersLayerRef.current;
    if (!layer) return;
    layer.clearLayers();

    const allPins = [...VERIFIED_BORI_PLACES];
    for (const osm of osmResults) {
      if (!allPins.some((p) => p.id === osm.id)) {
        allPins.push(osm);
      }
    }
    if (selectedPlace && !allPins.some((p) => p.id === selectedPlace.id)) {
      allPins.push(selectedPlace);
    }

    for (const place of allPins) {
      const isSelected = selectedPlace?.id === place.id;
      const marker = L.marker([place.lat, place.lng], {
        icon: createPurpleMarkerIcon(isSelected),
        title: place.name,
      });
      marker.on('click', () => {
        setSelectedPlace(place);
        mapInstanceRef.current?.panTo([place.lat, place.lng], { animate: true });
      });
      marker.addTo(layer);
    }
  }, [selectedPlace, osmResults]);

  function focusPlace(place: BoriPlace) {
    setSelectedPlace(place);
    setLocationNotice('');
    mapInstanceRef.current?.setView([place.lat, place.lng], 16, { animate: true });
  }

  function handleReturnToBori() {
    setLocationNotice('');
    mapInstanceRef.current?.setView(BORI_CENTER, BORI_DEFAULT_ZOOM, { animate: true });
  }

  function handleZoomIn() {
    mapInstanceRef.current?.zoomIn();
  }

  function handleZoomOut() {
    mapInstanceRef.current?.zoomOut();
  }

  function handleMyLocation() {
    setLocationNotice('');
    if (!navigator.geolocation) {
      setLocationNotice('Location service is not supported on this browser.');
      return;
    }

    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        const { latitude, longitude } = pos.coords;

        if (!isInsideBori(latitude, longitude)) {
          setLocationNotice(
            'Your current location is outside Bori, Rivers State. Bori Map stays focused on Bori.',
          );
          return;
        }

        const userLayer = userLocationLayerRef.current;
        if (userLayer) {
          userLayer.clearLayers();
          L.marker([latitude, longitude], {
            icon: createUserLocationIcon(),
            title: 'Your Location in Bori',
          }).addTo(userLayer);
        }

        mapInstanceRef.current?.setView([latitude, longitude], 17, { animate: true });
      },
      () => {
        setLocating(false);
        setLocationNotice('Unable to access your current location. Check location permissions.');
      },
      { enableHighAccuracy: true, timeout: 8000 },
    );
  }

  async function handleSearchSubmit(e: FormEvent) {
    e.preventDefault();
    const q = searchQuery.trim();
    if (!q) {
      setOsmResults([]);
      return;
    }

    // If local verified Bori place matches first, pan there immediately
    if (localFilteredPlaces.length > 0 && osmResults.length === 0) {
      focusPlace(localFilteredPlaces[0]);
    }

    setSearchingOsm(true);
    setLocationNotice('');
    try {
      const viewbox = `${BORI_BOUNDS_COORDS.west},${BORI_BOUNDS_COORDS.north},${BORI_BOUNDS_COORDS.east},${BORI_BOUNDS_COORDS.south}`;
      const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&q=${encodeURIComponent(
        `${q} Bori`,
      )}&viewbox=${viewbox}&bounded=1&countrycodes=ng&limit=6`;

      const res = await fetch(url);
      if (!res.ok) return;
      const data = (await res.json()) as Array<{
        place_id: number;
        display_name: string;
        name?: string;
        type?: string;
        lat: string;
        lon: string;
      }>;

      const parsed: BoriPlace[] = [];
      for (const item of data) {
        const lat = Number(item.lat);
        const lng = Number(item.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lng) || !isInsideBori(lat, lng)) continue;
        parsed.push({
          id: `osm-${item.place_id}`,
          name: item.name || item.display_name.split(',')[0] || 'Bori Location',
          category: item.type ? item.type.replace(/_/g, ' ') : 'Bori Place',
          lat,
          lng,
          description: item.display_name,
        });
      }

      setOsmResults(parsed);
      if (parsed.length > 0 && localFilteredPlaces.length === 0) {
        focusPlace(parsed[0]);
      } else if (parsed.length === 0 && localFilteredPlaces.length === 0) {
        setLocationNotice('No place found inside Bori for that search.');
      }
    } catch {
      if (localFilteredPlaces.length === 0) {
        setLocationNotice('Could not reach OpenStreetMap search right now.');
      }
    } finally {
      setSearchingOsm(false);
    }
  }

  return (
    <section className="bg-white dark:bg-[#161221] border-b sm:border sm:rounded-2xl border-[#EDE9FE] dark:border-[#2C2342] overflow-hidden">
      {/* Header + Search inside Bori */}
      <div className="p-4 border-b border-[#EDE9FE] dark:border-[#2C2342] space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#F5F3FF] dark:bg-[#231B36] text-[#6D28D9] dark:text-[#C4B5FD] flex items-center justify-center shrink-0">
              <MapPin size={19} />
            </div>
            <div className="min-w-0">
              <h1 className="font-display text-lg font-bold text-[#111111] dark:text-white truncate">
                Bori Map
              </h1>
              <p className="text-xs text-[#4B4458] dark:text-[#B8AECB] truncate">
                Bori, Khana LGA, Rivers State, Nigeria
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleReturnToBori}
            className="min-h-[40px] px-3 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] text-xs font-semibold text-[#5B21B6] dark:text-[#C4B5FD] inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
          >
            <RotateCcw size={14} />
            <span>Return to Bori</span>
          </button>
        </div>

        {/* Bori-only Search Bar */}
        <form onSubmit={handleSearchSubmit} className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search
              size={17}
              className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#5B21B6] dark:text-[#C4B5FD] pointer-events-none"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                if (!e.target.value.trim()) {
                  setOsmResults([]);
                  setLocationNotice('');
                }
              }}
              placeholder="Search places inside Bori (e.g. Kenpoly, Market, Hospital)..."
              aria-label="Search locations in Bori"
              className="w-full min-h-[44px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] pl-10 pr-9 py-2 text-sm text-[#111111] dark:text-white placeholder:text-[#6B5F7A] dark:placeholder:text-[#9D92B3] focus:outline-none focus:ring-2 focus:ring-[#6D28D9]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setOsmResults([]);
                  setLocationNotice('');
                }}
                aria-label="Clear map search"
                className="absolute right-0.5 top-1/2 -translate-y-1/2 min-w-[40px] min-h-[40px] flex items-center justify-center text-[#5B21B6] dark:text-[#C4B5FD] cursor-pointer"
              >
                <X size={16} />
              </button>
            )}
          </div>
          <button
            type="submit"
            disabled={searchingOsm}
            className="min-h-[44px] px-4 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-60 text-white text-xs font-semibold shrink-0 cursor-pointer"
          >
            {searchingOsm ? 'Finding...' : 'Find'}
          </button>
        </form>

        {/* Search Results Dropdown */}
        {searchQuery.trim() && displayedSearchPlaces.length > 0 && (
          <div className="rounded-xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] divide-y divide-[#EDE9FE] dark:divide-[#2C2342] max-h-48 overflow-y-auto">
            {displayedSearchPlaces.map((place) => (
              <button
                key={place.id}
                type="button"
                onClick={() => {
                  focusPlace(place);
                  setSearchQuery('');
                  setOsmResults([]);
                }}
                className="w-full px-3.5 py-2.5 text-left hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] flex items-start gap-2.5 cursor-pointer"
              >
                <MapPin size={16} className="text-[#6D28D9] dark:text-[#C4B5FD] mt-0.5 shrink-0" />
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-[#111111] dark:text-white truncate">
                    {place.name}
                  </p>
                  <p className="text-xs text-[#4B4458] dark:text-[#B8AECB] truncate">
                    {place.category} · {place.description}
                  </p>
                </div>
              </button>
            ))}
          </div>
        )}

        {/* Quick Landmark Buttons */}
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
          {VERIFIED_BORI_PLACES.map((place) => {
            const active = selectedPlace?.id === place.id;
            return (
              <button
                key={place.id}
                type="button"
                onClick={() => focusPlace(place)}
                className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer shrink-0 ${
                  active
                    ? 'bg-[#6D28D9] text-white'
                    : 'bg-[#F5F3FF] dark:bg-[#231B36] text-[#5B21B6] dark:text-[#C4B5FD] hover:bg-[#EDE9FE] dark:hover:bg-[#2E2347]'
                }`}
              >
                {place.name.split('(')[0].trim()}
              </button>
            );
          })}
        </div>

        {locationNotice && (
          <div
            role="status"
            className="rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#F5F3FF] dark:bg-[#231B36] px-3.5 py-2.5 text-xs font-semibold text-[#5B21B6] dark:text-[#C4B5FD]"
          >
            {locationNotice}
          </div>
        )}
      </div>

      {/* Real OpenStreetMap Canvas + Floating Map Controls */}
      <div className="relative w-full h-[380px] sm:h-[440px] bg-[#FAF8FF] dark:bg-[#0D0B14]">
        <div ref={mapContainerRef} className="w-full h-full z-10" />

        {/* Map Controls: Zoom +/- and My Current Location */}
        <div className="absolute top-3 right-3 z-20 flex flex-col gap-2">
          <button
            type="button"
            onClick={handleZoomIn}
            aria-label="Zoom in"
            className="w-11 h-11 rounded-xl bg-white dark:bg-[#161221] border border-[#DDD6FE] dark:border-[#34294D] text-[#5B21B6] dark:text-[#C4B5FD] shadow-md flex items-center justify-center hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] cursor-pointer"
          >
            <Plus size={19} />
          </button>
          <button
            type="button"
            onClick={handleZoomOut}
            aria-label="Zoom out"
            className="w-11 h-11 rounded-xl bg-white dark:bg-[#161221] border border-[#DDD6FE] dark:border-[#34294D] text-[#5B21B6] dark:text-[#C4B5FD] shadow-md flex items-center justify-center hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] cursor-pointer"
          >
            <Minus size={19} />
          </button>
          <button
            type="button"
            onClick={handleMyLocation}
            disabled={locating}
            aria-label="My Current Location"
            title="My Current Location"
            className="w-11 h-11 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-60 text-white shadow-md flex items-center justify-center cursor-pointer"
          >
            <Crosshair size={19} className={locating ? 'animate-pulse' : ''} />
          </button>
        </div>
      </div>

      {/* Selected Bori Pin Info Card */}
      {selectedPlace && (
        <div className="p-4 border-t border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="font-display text-sm font-bold text-[#111111] dark:text-white">
                {selectedPlace.name}
              </h2>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#6D28D9] dark:text-[#C4B5FD]">
                {selectedPlace.category}
              </span>
            </div>
            <p className="text-xs text-[#4B4458] dark:text-[#B8AECB] leading-relaxed">
              {selectedPlace.description}
            </p>
            <p className="text-[11px] font-mono text-[#5B4B75] dark:text-[#9D92B3]">
              {selectedPlace.lat.toFixed(5)}° N, {selectedPlace.lng.toFixed(5)}° E
            </p>
          </div>

          <button
            type="button"
            onClick={handleMyLocation}
            disabled={locating}
            className="min-h-[40px] px-3 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
          >
            <Crosshair size={14} />
            <span>{locating ? 'Locating...' : 'My Location'}</span>
          </button>
        </div>
      )}
    </section>
  );
}
