import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  Camera,
  Compass,
  Crosshair,
  MapPin,
  Minus,
  Navigation,
  Plus,
  RotateCcw,
  Search,
  ShoppingBag,
  Users,
  X,
} from 'lucide-react';
import type { BoriCustomPlace, MarketplaceItem, UserSummary } from '../types';
import { compressImageFiles, isAcceptableImageFile } from '../utils/imageCompress';
import { DEFAULT_FETCH_TIMEOUT_MS, fetchWithTimeout } from '../utils/network';
import { Avatar } from './Avatar';
import { EngineeringCampusMap } from './EngineeringCampusMap';
import { SwipeablePhotoGallery } from './MediaViewer';

import imgCampus from '../assets/images/bori_kenpoly_campus_1796812391586.jpg';
import imgEngineering from '../assets/images/bori_engineering_campus_1796812391324.jpg';
import imgMarket from '../assets/images/bori_main_market_1796812391596.jpg';
import imgGrammar from '../assets/images/bori_grammar_school_1796812392251.jpg';
import imgSecretariat from '../assets/images/bori_secretariat_town_1796812392696.jpg';
import imgCommunity from '../assets/images/bori_community_road_1796812393343.jpg';

interface BoriMapPageProps {
  token: string;
  onOpenMarketItem: (itemId: string) => void;
  onOpenProfile: (userId: string) => void;
}

interface BoriPlace {
  id: string;
  name: string;
  category: string;
  lat: number;
  lng: number;
  description: string;
  photoUrls: string[];
  kind: 'landmark' | 'community' | 'market_item' | 'osm';
  marketItem?: MarketplaceItem;
}

const BORI_CENTER: [number, number] = [4.67278, 7.37028];
const BORI_DEFAULT_ZOOM = 14;

const BORI_BOUNDS_COORDS = {
  south: 4.645,
  west: 7.328,
  north: 4.7,
  east: 7.402,
};

const VERIFIED_BORI_PLACES: BoriPlace[] = [
  {
    id: 'kenpoly-management',
    name: 'Kenpoly Management Campus',
    category: 'Campus',
    lat: 4.66917,
    lng: 7.37056,
    description: 'Kenule Beeson Saro-Wiwa Polytechnic Management & Main Academic Campus, Bori.',
    photoUrls: [imgCampus],
    kind: 'landmark',
  },
  {
    id: 'kenpoly-engineering',
    name: 'Kenpoly Engineering Campus',
    category: 'Campus',
    lat: 4.67172,
    lng: 7.34398,
    description: 'Kenpoly Engineering Faculty & Polytechnic Road Corridor, Bori.',
    photoUrls: [imgEngineering],
    kind: 'landmark',
  },
  {
    id: 'bori-main-market',
    name: 'Bori Main Market',
    category: 'Market',
    lat: 4.672,
    lng: 7.371,
    description: 'Central commercial market in Bori for safe student meetups and trading.',
    photoUrls: [imgMarket],
    kind: 'landmark',
  },
  {
    id: 'birabi-grammar',
    name: 'Birabi Memorial Grammar School, Bori',
    category: 'School',
    lat: 4.6741,
    lng: 7.3679,
    description: 'Historic secondary school landmark in the heart of Bori town.',
    photoUrls: [imgGrammar],
    kind: 'landmark',
  },
  {
    id: 'bori-police-command',
    name: 'Bori Police Area Command',
    category: 'Safety',
    lat: 4.6711,
    lng: 7.3674,
    description: 'Bori Police Area Command HQ in Khana LGA, Rivers State.',
    photoUrls: [imgSecretariat],
    kind: 'landmark',
  },
  {
    id: 'khana-secretariat',
    name: 'Khana LGA Secretariat, Bori',
    category: 'Government',
    lat: 4.67,
    lng: 7.365,
    description: 'Administrative headquarters for Khana Local Government Area in Bori.',
    photoUrls: [imgSecretariat],
    kind: 'landmark',
  },
  {
    id: 'bori-town',
    name: 'Bori Town',
    category: 'Town Center',
    lat: 4.67472,
    lng: 7.36556,
    description: 'Central Bori urban core connecting campus roads, hostels, and shops.',
    photoUrls: [imgCommunity],
    kind: 'landmark',
  },
  {
    id: 'kaani-bori',
    name: 'Kaani',
    category: 'Community',
    lat: 4.6875,
    lng: 7.3595,
    description: 'Kaani community on the northern approach of Bori, Khana LGA.',
    photoUrls: [imgCommunity],
    kind: 'landmark',
  },
  {
    id: 'yeghe-bori',
    name: 'Yeghe',
    category: 'Community',
    lat: 4.6765,
    lng: 7.3355,
    description: 'Yeghe community corridor bordering the western Kenpoly axis.',
    photoUrls: [imgCommunity],
    kind: 'landmark',
  },
  {
    id: 'zaakpon-bori',
    name: 'Zaakpon',
    category: 'Community',
    lat: 4.6845,
    lng: 7.3815,
    description: 'Zaakpon community on the eastern edge of Bori town.',
    photoUrls: [imgCommunity],
    kind: 'landmark',
  },
  {
    id: 'betem-3-bori',
    name: 'Betem 3',
    category: 'Community',
    lat: 4.6565,
    lng: 7.347,
    description: 'Betem 3 community south-west of Kenpoly in Khana LGA.',
    photoUrls: [imgCommunity],
    kind: 'landmark',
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

function getBoriCoordsForLocationText(locationText: string, indexOffset: number): [number, number] {
  const lower = locationText.toLowerCase();
  let baseLat = 4.66917;
  let baseLng = 7.37056;

  if (lower.includes('market')) {
    baseLat = 4.672;
    baseLng = 7.371;
  } else if (lower.includes('engineering')) {
    baseLat = 4.67172;
    baseLng = 7.34398;
  } else if (lower.includes('gate') || lower.includes('polytechnic')) {
    baseLat = 4.6699;
    baseLng = 7.3694;
  } else if (lower.includes('secretariat') || lower.includes('police')) {
    baseLat = 4.6705;
    baseLng = 7.3662;
  } else if (lower.includes('birabi') || lower.includes('grammar')) {
    baseLat = 4.6741;
    baseLng = 7.3679;
  } else if (lower.includes('kaani')) {
    baseLat = 4.6875;
    baseLng = 7.3595;
  } else if (lower.includes('yeghe')) {
    baseLat = 4.6765;
    baseLng = 7.3355;
  } else if (lower.includes('zaakpon')) {
    baseLat = 4.6845;
    baseLng = 7.3815;
  } else if (lower.includes('betem')) {
    baseLat = 4.6565;
    baseLng = 7.347;
  } else if (lower.includes('town')) {
    baseLat = 4.67472;
    baseLng = 7.36556;
  }

  // Deterministic spread so multiple market items in the same hub don't stack invisibly
  const angle = (indexOffset * 137.5 * Math.PI) / 180;
  const radius = 0.00045 + (indexOffset % 3) * 0.00025;
  return [
    Math.min(BORI_BOUNDS_COORDS.north - 0.001, Math.max(BORI_BOUNDS_COORDS.south + 0.001, baseLat + Math.sin(angle) * radius)),
    Math.min(BORI_BOUNDS_COORDS.east - 0.001, Math.max(BORI_BOUNDS_COORDS.west + 0.001, baseLng + Math.cos(angle) * radius)),
  ];
}

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * (2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

function createPinIcon(kind: BoriPlace['kind'], selected: boolean): L.DivIcon {
  const size = selected ? 36 : 28;
  const fill =
    kind === 'market_item'
      ? selected
        ? '#4C1D95'
        : '#7C3AED'
      : selected
        ? '#3B0764'
        : '#6D28D9';
  const inner =
    kind === 'market_item'
      ? '<rect x="9" y="7" width="6" height="6" rx="1.5" fill="#FFFFFF"/>'
      : '<circle cx="12" cy="10" r="3" fill="#FFFFFF"/>';
  return L.divIcon({
    className: '',
    iconSize: [size, size],
    iconAnchor: [size / 2, size],
    html: `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" style="display:block;filter:drop-shadow(0 2px 4px rgba(0,0,0,0.32));">
      <path d="M12 2C7.58 2 4 5.58 4 10C4 15.25 12 22 12 22C12 22 20 15.25 20 10C20 5.58 16.42 2 12 2Z" fill="${fill}" stroke="#FFFFFF" stroke-width="2"/>
      ${inner}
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

export function BoriMapPage({
  token,
  onOpenMarketItem,
  onOpenProfile,
}: BoriMapPageProps) {
  const [mapView, setMapView] = useState<'engineering' | 'bori'>('engineering');

  if (mapView === 'engineering') {
    return <EngineeringCampusMap onSwitchToBoriMap={() => setMapView('bori')} />;
  }

  return (
    <WiderBoriMapView
      token={token}
      onOpenMarketItem={onOpenMarketItem}
      onOpenProfile={onOpenProfile}
      onSwitchToEngineering={() => setMapView('engineering')}
    />
  );
}

function WiderBoriMapView({
  token,
  onOpenMarketItem,
  onOpenProfile,
  onSwitchToEngineering,
}: BoriMapPageProps & { onSwitchToEngineering: () => void }) {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);
  const routeLayerRef = useRef<L.LayerGroup | null>(null);
  const userLocationLayerRef = useRef<L.LayerGroup | null>(null);

  const [communityPlaces, setCommunityPlaces] = useState<BoriPlace[]>([]);
  const [marketPlaces, setMarketPlaces] = useState<BoriPlace[]>([]);
  const [selectedPlace, setSelectedPlace] = useState<BoriPlace>(VERIFIED_BORI_PLACES[0]);
  const [searchQuery, setSearchQuery] = useState('');
  const [osmResults, setOsmResults] = useState<BoriPlace[]>([]);
  const [searchingOsm, setSearchingOsm] = useState(false);
  const [locationNotice, setLocationNotice] = useState('');
  const [locating, setLocating] = useState(false);
  const [userCoords, setUserCoords] = useState<[number, number] | null>(null);

  // In-app Direction summary
  const [directionInfo, setDirectionInfo] = useState<{
    fromLabel: string;
    toName: string;
    distanceText: string;
    walkMinutes: number;
    kekeMinutes: number;
  } | null>(null);

  // Nearby People & Items drawer
  const [nearbyOpen, setNearbyOpen] = useState(false);
  const [nearbyLoading, setNearbyLoading] = useState(false);
  const [nearbyItems, setNearbyItems] = useState<MarketplaceItem[]>([]);
  const [nearbyPeople, setNearbyPeople] = useState<UserSummary[]>([]);

  // Add Place Modal + Map Pin Picker
  const [addPlaceOpen, setAddPlaceOpen] = useState(false);
  const [pickingOnMap, setPickingOnMap] = useState(false);
  const [newPlaceName, setNewPlaceName] = useState('');
  const [newPlaceCategory, setNewPlaceCategory] = useState('Campus / Hostel');
  const [newPlaceDesc, setNewPlaceDesc] = useState('');
  const [newPlaceCoords, setNewPlaceCoords] = useState<[number, number]>(BORI_CENTER);
  const [newPlacePhotos, setNewPlacePhotos] = useState<File[]>([]);
  const [newPlacePhotoUrls, setNewPlacePhotoUrls] = useState<string[]>([]);
  const [addPlaceError, setAddPlaceError] = useState('');
  const [savingPlace, setSavingPlace] = useState(false);
  const addPhotoInputRef = useRef<HTMLInputElement | null>(null);

  const loadPlacesAndMarkets = useCallback(async () => {
    try {
      const [placesRes, marketRes] = await Promise.all([
        fetchWithTimeout('/api/bori-map/places', { headers: { Authorization: `Bearer ${token}` } }),
        fetchWithTimeout('/api/marketplace', { headers: { Authorization: `Bearer ${token}` } }),
      ]);

      const placesData = await placesRes.json().catch(() => ({ places: [] }));
      if (Array.isArray(placesData.places)) {
        setCommunityPlaces(
          (placesData.places as BoriCustomPlace[]).map((p) => ({
            id: `custom-${p.id}`,
            name: p.name,
            category: p.category,
            lat: p.lat,
            lng: p.lng,
            description: p.description,
            photoUrls: p.photoUrls && p.photoUrls.length > 0 ? p.photoUrls : [imgCommunity],
            kind: 'community' as const,
          })),
        );
      }

      const marketData = await marketRes.json().catch(() => ({ items: [] }));
      if (Array.isArray(marketData.items)) {
        const activeItems = (marketData.items as MarketplaceItem[]).filter(
          (m) => m.status !== 'sold',
        );
        setMarketPlaces(
          activeItems.map((item, idx) => {
            const [lat, lng] = getBoriCoordsForLocationText(item.location, idx);
            return {
              id: `market-${item.id}`,
              name: `${item.title} (₦${item.priceNgn.toLocaleString('en-NG')})`,
              category: `Market · ${item.category}`,
              lat,
              lng,
              description: `${item.location} — ${item.description}`,
              photoUrls: item.mediaType === 'photo' ? item.mediaUrls : [imgMarket],
              kind: 'market_item' as const,
              marketItem: item,
            };
          }),
        );
      }
    } catch {
      // Keep verified places visible if network poll fails
    }
  }, [token]);

  useEffect(() => {
    loadPlacesAndMarkets();
  }, [loadPlacesAndMarkets]);

  useEffect(() => {
    return () => {
      newPlacePhotoUrls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [newPlacePhotoUrls]);

  const allMapPlaces = useMemo(() => {
    const combined = [...VERIFIED_BORI_PLACES, ...communityPlaces, ...marketPlaces];
    for (const osm of osmResults) {
      if (!combined.some((p) => p.id === osm.id)) {
        combined.push(osm);
      }
    }
    return combined;
  }, [communityPlaces, marketPlaces, osmResults]);

  const filteredSearchPlaces = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    // Strict search matching place name or category first, fallback to description
    const primary = allMapPlaces.filter(
      (p) => p.name.toLowerCase().includes(q) || p.category.toLowerCase().includes(q),
    );
    if (primary.length > 0) return primary;
    return allMapPlaces.filter((p) => p.description.toLowerCase().includes(q));
  }, [searchQuery, allMapPlaces]);

  // Initialize Leaflet Map locked inside Bori, Khana LGA, Rivers State
  useEffect(() => {
    if (!mapContainerRef.current || mapInstanceRef.current) return;

    const bounds = L.latLngBounds(
      [BORI_BOUNDS_COORDS.south, BORI_BOUNDS_COORDS.west],
      [BORI_BOUNDS_COORDS.north, BORI_BOUNDS_COORDS.east],
    );

    const map = L.map(mapContainerRef.current, {
      center: BORI_CENTER,
      zoom: BORI_DEFAULT_ZOOM,
      minZoom: 13,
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

    const routeLayer = L.layerGroup().addTo(map);
    const markersLayer = L.layerGroup().addTo(map);
    const userLocationLayer = L.layerGroup().addTo(map);

    mapInstanceRef.current = map;
    routeLayerRef.current = routeLayer;
    markersLayerRef.current = markersLayer;
    userLocationLayerRef.current = userLocationLayer;

    return () => {
      map.remove();
      mapInstanceRef.current = null;
      routeLayerRef.current = null;
      markersLayerRef.current = null;
      userLocationLayerRef.current = null;
    };
  }, []);

  // Map click listener when picking coordinates for a new Bori place
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    const onClick = (ev: L.LeafletMouseEvent) => {
      if (!pickingOnMap) return;
      const { lat, lng } = ev.latlng;
      if (!isInsideBori(lat, lng)) {
        setLocationNotice('Tap inside Bori, Rivers State to pick a place.');
        return;
      }
      setNewPlaceCoords([lat, lng]);
      setPickingOnMap(false);
      setAddPlaceOpen(true);
      setLocationNotice('');
    };

    map.on('click', onClick);
    return () => {
      map.off('click', onClick);
    };
  }, [pickingOnMap]);

  // Render markers on map
  useEffect(() => {
    const layer = markersLayerRef.current;
    if (!layer) return;
    layer.clearLayers();

    const pinsToShow = searchQuery.trim() ? filteredSearchPlaces : allMapPlaces;

    for (const place of pinsToShow) {
      const isSelected = selectedPlace?.id === place.id;
      const marker = L.marker([place.lat, place.lng], {
        icon: createPinIcon(place.kind, isSelected),
        title: place.name,
      });
      marker.on('click', () => {
        if (pickingOnMap) return;
        setSelectedPlace(place);
        setDirectionInfo(null);
        setNearbyOpen(false);
        routeLayerRef.current?.clearLayers();
        mapInstanceRef.current?.panTo([place.lat, place.lng], { animate: true });
      });
      marker.addTo(layer);
    }
  }, [allMapPlaces, filteredSearchPlaces, searchQuery, selectedPlace, pickingOnMap]);

  function focusPlace(place: BoriPlace) {
    setSelectedPlace(place);
    setLocationNotice('');
    setDirectionInfo(null);
    setNearbyOpen(false);
    routeLayerRef.current?.clearLayers();
    mapInstanceRef.current?.setView([place.lat, place.lng], 16, { animate: true });
  }

  function handleReturnToBori() {
    setLocationNotice('');
    setDirectionInfo(null);
    routeLayerRef.current?.clearLayers();
    mapInstanceRef.current?.setView(BORI_CENTER, BORI_DEFAULT_ZOOM, { animate: true });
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
            'Your current GPS is outside Bori. Bori Map stays focused on Bori, Khana LGA.',
          );
          return;
        }

        setUserCoords([latitude, longitude]);
        const userLayer = userLocationLayerRef.current;
        if (userLayer) {
          userLayer.clearLayers();
          L.marker([latitude, longitude], {
            icon: createUserLocationIcon(),
            title: 'Your Location in Bori',
          }).addTo(userLayer);
        }

        mapInstanceRef.current?.setView([latitude, longitude], 16, { animate: true });
      },
      () => {
        setLocating(false);
        setLocationNotice('Unable to access current GPS location.');
      },
      { enableHighAccuracy: true, timeout: 8000 },
    );
  }

  function handleGetDirections(place: BoriPlace) {
    const startCoords: [number, number] = userCoords ?? [4.66917, 7.37056];
    const fromLabel = userCoords ? 'Your Location in Bori' : 'Kenpoly Management Campus';
    const distKm = haversineKm(startCoords[0], startCoords[1], place.lat, place.lng);
    const distanceText =
      distKm < 1 ? `${Math.round(distKm * 1000)} m` : `${distKm.toFixed(2)} km`;
    const walkMinutes = Math.max(1, Math.round((distKm / 4.5) * 60));
    const kekeMinutes = Math.max(1, Math.round((distKm / 25) * 60));

    const routeLayer = routeLayerRef.current;
    const map = mapInstanceRef.current;
    if (routeLayer && map) {
      routeLayer.clearLayers();
      const line = L.polyline([startCoords, [place.lat, place.lng]], {
        color: '#6D28D9',
        weight: 4,
        dashArray: '8, 6',
      }).addTo(routeLayer);
      map.fitBounds(line.getBounds(), { padding: [45, 45], maxZoom: 16 });
    }

    setDirectionInfo({
      fromLabel,
      toName: place.name,
      distanceText,
      walkMinutes,
      kekeMinutes,
    });
  }

  async function handleSeeNearby(place: BoriPlace) {
    setNearbyOpen(true);
    setNearbyLoading(true);
    try {
      const res = await fetchWithTimeout(
        `/api/bori-map/nearby?q=${encodeURIComponent(place.name)}`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      const data = await res.json().catch(() => ({ items: [], people: [] }));
      setNearbyItems(Array.isArray(data.items) ? (data.items as MarketplaceItem[]) : []);
      setNearbyPeople(Array.isArray(data.people) ? (data.people as UserSummary[]) : []);
    } finally {
      setNearbyLoading(false);
    }
  }

  async function handleSearchSubmit(e: FormEvent) {
    e.preventDefault();
    const q = searchQuery.trim();
    if (!q) {
      setOsmResults([]);
      return;
    }

    if (filteredSearchPlaces.length > 0) {
      focusPlace(filteredSearchPlaces[0]);
      return;
    }

    setSearchingOsm(true);
    setLocationNotice('');
    try {
      const viewbox = `${BORI_BOUNDS_COORDS.west},${BORI_BOUNDS_COORDS.north},${BORI_BOUNDS_COORDS.east},${BORI_BOUNDS_COORDS.south}`;
      const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&q=${encodeURIComponent(
        `${q} Bori`,
      )}&viewbox=${viewbox}&bounded=1&countrycodes=ng&limit=5`;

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
          photoUrls: [imgCommunity],
          kind: 'osm',
        });
      }

      setOsmResults(parsed);
      if (parsed.length > 0) {
        focusPlace(parsed[0]);
      } else {
        setLocationNotice('No place found inside Bori for that search.');
      }
    } catch {
      setLocationNotice('Could not reach OpenStreetMap search right now.');
    } finally {
      setSearchingOsm(false);
    }
  }

  function handleSelectPlacePhotos(e: ChangeEvent<HTMLInputElement>) {
    const picked = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (picked.length === 0) return;
    setAddPlaceError('');

    if (newPlacePhotos.length + picked.length > 5) {
      setAddPlaceError('You can upload up to 5 photos.');
      return;
    }

    for (const f of picked) {
      if (!isAcceptableImageFile(f)) {
        setAddPlaceError('Please select image files only.');
        return;
      }
      if (f.size > 5 * 1024 * 1024) {
        setAddPlaceError('Each photo must be under 5 MB.');
        return;
      }
    }

    const urls = picked.map((f) => URL.createObjectURL(f));
    setNewPlacePhotos((prev) => [...prev, ...picked]);
    setNewPlacePhotoUrls((prev) => [...prev, ...urls]);
  }

  async function handleSaveNewPlace(e: FormEvent) {
    e.preventDefault();
    if (savingPlace) return;
    setAddPlaceError('');

    if (newPlaceName.trim().length < 2) {
      setAddPlaceError('Enter a valid place name in Bori.');
      return;
    }
    if (newPlaceDesc.trim().length < 3) {
      setAddPlaceError('Enter a short description for this place.');
      return;
    }
    if (newPlacePhotos.length === 0) {
      setAddPlaceError('Add 1 to 5 photos of this Bori place.');
      return;
    }

    setSavingPlace(true);
    try {
      const compressed = await compressImageFiles(newPlacePhotos, {
        maxDimension: 1080,
        maxBytes: 480 * 1024,
      });
      const formData = new FormData();
      formData.append('name', newPlaceName.trim());
      formData.append('category', newPlaceCategory.trim());
      formData.append('description', newPlaceDesc.trim());
      formData.append('lat', String(newPlaceCoords[0]));
      formData.append('lng', String(newPlaceCoords[1]));
      for (const f of compressed) {
        formData.append('photos', f);
      }

      const res = await fetchWithTimeout(
        '/api/bori-map/places',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: formData,
        },
        DEFAULT_FETCH_TIMEOUT_MS,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.place) {
        setAddPlaceError(typeof data.error === 'string' ? data.error : 'Could not add place.');
        return;
      }

      const saved = data.place as BoriCustomPlace;
      const newBoriPlace: BoriPlace = {
        id: `custom-${saved.id}`,
        name: saved.name,
        category: saved.category,
        lat: saved.lat,
        lng: saved.lng,
        description: saved.description,
        photoUrls: saved.photoUrls.length > 0 ? saved.photoUrls : [imgCommunity],
        kind: 'community',
      };

      setCommunityPlaces((prev) => [newBoriPlace, ...prev]);
      newPlacePhotoUrls.forEach((u) => URL.revokeObjectURL(u));
      setNewPlaceName('');
      setNewPlaceDesc('');
      setNewPlacePhotos([]);
      setNewPlacePhotoUrls([]);
      setAddPlaceOpen(false);
      focusPlace(newBoriPlace);
    } catch {
      setAddPlaceError('Network error saving place.');
    } finally {
      setSavingPlace(false);
    }
  }

  return (
    <section className="bg-white dark:bg-[#161221] border-b sm:border sm:rounded-2xl border-[#EDE9FE] dark:border-[#2C2342] overflow-hidden">
      {/* Header + Add Place + Return to Bori */}
      <div className="p-4 border-b border-[#EDE9FE] dark:border-[#2C2342] space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#6D28D9] text-white flex items-center justify-center shrink-0">
              <MapPin size={19} />
            </div>
            <div className="min-w-0">
              <h1 className="font-display text-lg font-bold text-[#111111] dark:text-white truncate">
                Bori Map
              </h1>
              <p className="text-xs text-[#4B4458] dark:text-[#B8AECB] truncate">
                Real Bori, Khana LGA, Rivers State · {marketPlaces.length} market pins live
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                setAddPlaceError('');
                setAddPlaceOpen(true);
              }}
              className="min-h-[38px] px-3 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
            >
              <Plus size={14} />
              <span>Add Place</span>
            </button>
            <button
              type="button"
              onClick={handleReturnToBori}
              aria-label="Return to Bori center"
              className="min-h-[38px] px-2.5 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] text-xs font-semibold text-[#5B21B6] dark:text-[#C4B5FD] inline-flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw size={14} />
              <span className="hidden sm:inline">Center</span>
            </button>
          </div>
        </div>

        <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#FAF8FF] dark:bg-[#1B1529] border border-[#EDE9FE] dark:border-[#2C2342]">
          <button
            type="button"
            onClick={onSwitchToEngineering}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold text-[#7C3AED] dark:text-[#A855F7] hover:bg-[#EDE9FE] dark:hover:bg-[#2E2347] cursor-pointer"
          >
            Campuses (2)
          </button>
          <span className="px-3 py-1.5 rounded-lg bg-[#7C3AED] text-white text-xs font-bold">
            Wider Bori Map
          </span>
        </div>

        {/* Search Bar strictly inside Bori */}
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
              placeholder="Search places in Bori (e.g. Market, Kenpoly, Kaani)..."
              aria-label="Search locations inside Bori"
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
                className="absolute right-0.5 top-1/2 -translate-y-1/2 min-w-[40px] min-h-[40px] flex items-center justify-center text-[#5B21B6] cursor-pointer"
              >
                <X size={16} />
              </button>
            )}
          </div>
          <button
            type="submit"
            disabled={searchingOsm}
            className="min-h-[44px] px-4 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-60 text-white text-xs font-bold shrink-0 cursor-pointer"
          >
            {searchingOsm ? '...' : 'Find'}
          </button>
        </form>

        {/* Filtered Search Results */}
        {searchQuery.trim() && filteredSearchPlaces.length > 0 && (
          <div className="rounded-xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] divide-y divide-[#EDE9FE] dark:divide-[#2C2342] max-h-48 overflow-y-auto">
            {filteredSearchPlaces.map((place) => (
              <button
                key={place.id}
                type="button"
                onClick={() => {
                  focusPlace(place);
                  setSearchQuery('');
                }}
                className="w-full px-3.5 py-2.5 text-left hover:bg-[#F5F3FF] dark:hover:bg-[#231B36] flex items-start gap-2.5 cursor-pointer"
              >
                <MapPin size={16} className="text-[#6D28D9] dark:text-[#C4B5FD] mt-0.5 shrink-0" />
                <div className="min-w-0">
                  <p className="text-sm font-bold text-[#111111] dark:text-white truncate">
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

        {/* Quick Real Bori Landmark Pills */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
          {VERIFIED_BORI_PLACES.map((place) => {
            const active = selectedPlace?.id === place.id;
            return (
              <button
                key={place.id}
                type="button"
                onClick={() => focusPlace(place)}
                className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer shrink-0 ${
                  active
                    ? 'bg-[#6D28D9] text-white'
                    : 'bg-[#F5F3FF] dark:bg-[#231B36] text-[#5B21B6] dark:text-[#C4B5FD] hover:bg-[#EDE9FE]'
                }`}
              >
                {place.name}
              </button>
            );
          })}
        </div>

        {pickingOnMap && (
          <div className="rounded-xl bg-[#6D28D9] text-white px-3.5 py-2.5 text-xs font-bold flex items-center justify-between gap-2">
            <span>Tap anywhere on the Bori map to drop your new place pin.</span>
            <button
              type="button"
              onClick={() => {
                setPickingOnMap(false);
                setAddPlaceOpen(true);
              }}
              className="underline shrink-0 cursor-pointer"
            >
              Cancel
            </button>
          </div>
        )}

        {locationNotice && (
          <div
            role="status"
            className="rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#F5F3FF] dark:bg-[#231B36] px-3.5 py-2.5 text-xs font-semibold text-[#5B21B6] dark:text-[#C4B5FD]"
          >
            {locationNotice}
          </div>
        )}
      </div>

      {/* Real OpenStreetMap Canvas + Controls */}
      <div className="relative w-full h-[360px] sm:h-[420px] bg-[#FAF8FF] dark:bg-[#0D0B14]">
        <div ref={mapContainerRef} className="w-full h-full z-10" />

        <div className="absolute top-3 right-3 z-20 flex flex-col gap-2">
          <button
            type="button"
            onClick={() => mapInstanceRef.current?.zoomIn()}
            aria-label="Zoom in"
            className="w-11 h-11 rounded-xl bg-white dark:bg-[#161221] border border-[#DDD6FE] dark:border-[#34294D] text-[#5B21B6] dark:text-[#C4B5FD] shadow-md flex items-center justify-center cursor-pointer"
          >
            <Plus size={19} />
          </button>
          <button
            type="button"
            onClick={() => mapInstanceRef.current?.zoomOut()}
            aria-label="Zoom out"
            className="w-11 h-11 rounded-xl bg-white dark:bg-[#161221] border border-[#DDD6FE] dark:border-[#34294D] text-[#5B21B6] dark:text-[#C4B5FD] shadow-md flex items-center justify-center cursor-pointer"
          >
            <Minus size={19} />
          </button>
          <button
            type="button"
            onClick={handleMyLocation}
            disabled={locating}
            aria-label="My Current Location"
            className="w-11 h-11 rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-60 text-white shadow-md flex items-center justify-center cursor-pointer"
          >
            <Crosshair size={19} className={locating ? 'animate-pulse' : ''} />
          </button>
        </div>
      </div>

      {/* Selected Pin Info Card */}
      {selectedPlace && (
        <div className="p-4 border-t border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] space-y-3">
          {selectedPlace.photoUrls.length > 0 && (
            <SwipeablePhotoGallery
              images={selectedPlace.photoUrls}
              altPrefix={selectedPlace.name}
              compact
              roundedClass="rounded-2xl"
            />
          )}

          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-base font-bold text-[#111111] dark:text-white">
                {selectedPlace.name}
              </h2>
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#6D28D9] dark:text-[#C4B5FD] shrink-0">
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

          {directionInfo && (
            <div className="rounded-xl border border-[#6D28D9]/40 bg-white dark:bg-[#161221] p-3 text-xs space-y-1">
              <p className="font-bold text-[#6D28D9] dark:text-[#C4B5FD] flex items-center gap-1.5">
                <Compass size={14} />
                <span>
                  Bori Route: {directionInfo.fromLabel} → {directionInfo.toName}
                </span>
              </p>
              <p className="text-[#111111] dark:text-white font-semibold">
                Distance: {directionInfo.distanceText} · ~{directionInfo.walkMinutes} min walk · ~
                {directionInfo.kekeMinutes} min Keke/Okada
              </p>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {selectedPlace.marketItem ? (
              <button
                type="button"
                onClick={() => onOpenMarketItem(selectedPlace.marketItem!.id)}
                className="min-h-[44px] rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer sm:col-span-2"
              >
                <ShoppingBag size={15} />
                <span>Open Market Item</span>
              </button>
            ) : null}

            <button
              type="button"
              onClick={() => handleGetDirections(selectedPlace)}
              className="min-h-[44px] rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Navigation size={15} />
              <span>Get Direction</span>
            </button>

            <button
              type="button"
              onClick={() => handleSeeNearby(selectedPlace)}
              className="min-h-[44px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#161221] text-[#5B21B6] dark:text-[#C4B5FD] text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Users size={15} />
              <span>See People / Items Near Here</span>
            </button>
          </div>

          {/* People & Market Items Near This Bori Location */}
          {nearbyOpen && (
            <div className="rounded-2xl border border-[#EDE9FE] dark:border-[#2C2342] bg-white dark:bg-[#161221] p-3.5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-bold text-[#111111] dark:text-white">
                  Nearby in Bori
                </h3>
                <button
                  type="button"
                  onClick={() => setNearbyOpen(false)}
                  className="text-xs font-semibold text-[#6D28D9] cursor-pointer"
                >
                  Close
                </button>
              </div>

              {nearbyLoading ? (
                <p className="text-xs text-[#4B4458] dark:text-[#B8AECB]">Searching nearby...</p>
              ) : (
                <div className="space-y-3">
                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-wider text-[#5B21B6] dark:text-[#C4B5FD] mb-1.5">
                      Marketplace Items ({nearbyItems.length})
                    </p>
                    {nearbyItems.length === 0 ? (
                      <p className="text-xs text-[#4B4458] dark:text-[#B8AECB]">
                        No active market items nearby yet.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {nearbyItems.slice(0, 6).map((item) => (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => onOpenMarketItem(item.id)}
                            className="w-full flex items-center gap-2.5 p-2 rounded-xl bg-[#FAF8FF] dark:bg-[#1B1529] hover:bg-[#F5F3FF] text-left cursor-pointer"
                          >
                            {item.mediaType === 'photo' && item.mediaUrls[0] ? (
                              <img
                                src={item.mediaUrls[0]}
                                alt={item.title}
                                className="w-10 h-10 rounded-lg object-cover shrink-0"
                              />
                            ) : (
                              <div className="w-10 h-10 rounded-lg bg-[#6D28D9] text-white flex items-center justify-center shrink-0">
                                <ShoppingBag size={16} />
                              </div>
                            )}
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-bold text-[#111111] dark:text-white truncate">
                                {item.title}
                              </p>
                              <p className="text-[11px] font-bold text-[#6D28D9] dark:text-[#C4B5FD]">
                                ₦{item.priceNgn.toLocaleString('en-NG')} · {item.location}
                              </p>
                            </div>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-wider text-[#5B21B6] dark:text-[#C4B5FD] mb-1.5">
                      Students & Sellers ({nearbyPeople.length})
                    </p>
                    {nearbyPeople.length === 0 ? (
                      <p className="text-xs text-[#4B4458] dark:text-[#B8AECB]">
                        No users active yet.
                      </p>
                    ) : (
                      <div className="space-y-1.5">
                        {nearbyPeople.slice(0, 6).map((person) => (
                          <button
                            key={person.id}
                            type="button"
                            onClick={() => onOpenProfile(person.id)}
                            className="w-full flex items-center gap-2.5 p-1.5 rounded-xl hover:bg-[#FAF8FF] dark:hover:bg-[#1B1529] text-left cursor-pointer"
                          >
                            <Avatar src={person.profilePhoto} alt={person.fullName} size="sm" />
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-[#111111] dark:text-white truncate">
                                {person.fullName} (@{person.nickname})
                              </p>
                              <p className="text-[11px] text-[#4B4458] dark:text-[#B8AECB] truncate">
                                {person.department} - {person.level}
                              </p>
                            </div>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ADD NEW BORI PLACE MODAL */}
      {addPlaceOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => !savingPlace && setAddPlaceOpen(false)}
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleSaveNewPlace}
            className="w-full sm:max-w-md bg-white dark:bg-[#161221] rounded-t-3xl sm:rounded-3xl border border-[#EDE9FE] dark:border-[#2C2342] p-5 space-y-3.5 shadow-xl max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-[#111111] dark:text-white">
                Add Place in Bori
              </h2>
              <button
                type="button"
                onClick={() => !savingPlace && setAddPlaceOpen(false)}
                className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-[#4B4458] cursor-pointer"
              >
                <X size={20} />
              </button>
            </div>

            {addPlaceError && (
              <p role="alert" className="text-xs font-bold text-red-600">
                {addPlaceError}
              </p>
            )}

            <div>
              <label className="block text-xs font-bold text-[#111111] dark:text-white mb-1">
                Place Name *
              </label>
              <input
                type="text"
                required
                maxLength={100}
                value={newPlaceName}
                onChange={(e) => setNewPlaceName(e.target.value)}
                placeholder="e.g. Kenpoly Gate Bookshop"
                className="w-full min-h-[42px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] px-3 text-base text-[#111111] dark:text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-[#111111] dark:text-white mb-1">
                Category
              </label>
              <input
                type="text"
                maxLength={40}
                value={newPlaceCategory}
                onChange={(e) => setNewPlaceCategory(e.target.value)}
                className="w-full min-h-[42px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] px-3 text-base text-[#111111] dark:text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-[#111111] dark:text-white mb-1">
                Short Description *
              </label>
              <textarea
                rows={2}
                required
                maxLength={600}
                value={newPlaceDesc}
                onChange={(e) => setNewPlaceDesc(e.target.value)}
                placeholder="Describe this location in Bori..."
                className="w-full rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] p-3 text-base text-[#111111] dark:text-white"
              />
            </div>

            <div className="rounded-xl border border-[#EDE9FE] dark:border-[#2C2342] bg-[#FAF8FF] dark:bg-[#1B1529] p-3 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-bold text-[#111111] dark:text-white">Map Pin Coordinates</p>
                <p className="text-[11px] font-mono text-[#5B21B6] dark:text-[#C4B5FD]">
                  {newPlaceCoords[0].toFixed(5)}° N, {newPlaceCoords[1].toFixed(5)}° E
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setAddPlaceOpen(false);
                  setPickingOnMap(true);
                }}
                className="min-h-[38px] px-3 rounded-xl bg-[#6D28D9] text-white text-xs font-bold shrink-0 cursor-pointer"
              >
                Tap Map to Pick Pin
              </button>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-[#111111] dark:text-white">
                  Photos (1–5) *
                </label>
                <span className="text-xs font-bold text-[#6D28D9] tabular-nums">
                  {newPlacePhotos.length}/5
                </span>
              </div>

              <button
                type="button"
                onClick={() => addPhotoInputRef.current?.click()}
                className="w-full min-h-[42px] rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-[#FAF8FF] dark:bg-[#1B1529] text-xs font-bold text-[#5B21B6] dark:text-[#C4B5FD] inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <Camera size={16} />
                <span>Add 1–5 Photos</span>
              </button>

              <input
                ref={addPhotoInputRef}
                type="file"
                multiple
                accept="image/*,.heic,.heif"
                className="hidden"
                onChange={handleSelectPlacePhotos}
              />

              {newPlacePhotoUrls.length > 0 && (
                <div className="flex items-center gap-2 overflow-x-auto pb-1">
                  {newPlacePhotoUrls.map((url, idx) => (
                    <div key={url} className="relative w-14 h-14 shrink-0">
                      <img
                        src={url}
                        alt={`Place preview ${idx + 1}`}
                        className="w-14 h-14 rounded-xl object-cover border border-[#DDD6FE]"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          URL.revokeObjectURL(url);
                          setNewPlacePhotos((p) => p.filter((_, i) => i !== idx));
                          setNewPlacePhotoUrls((p) => p.filter((_, i) => i !== idx));
                        }}
                        className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-[#111111] text-white flex items-center justify-center cursor-pointer"
                      >
                        <X size={11} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={savingPlace}
              className="w-full min-h-[46px] rounded-xl bg-[#6D28D9] hover:bg-[#5B21B6] disabled:opacity-50 text-white text-sm font-bold cursor-pointer"
            >
              {savingPlace ? 'Saving Place...' : 'Save Place on Bori Map'}
            </button>
          </form>
        </div>
      )}
    </section>
  );
}
