import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import 'leaflet-routing-machine';
import 'leaflet-routing-machine/dist/leaflet-routing-machine.css';
import {
  Compass,
  Crosshair,
  Download,
  ExternalLink,
  FlaskConical,
  MapPin,
  Navigation,
  RotateCcw,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';

type CampusId = 'engineering' | 'management';

type CampusSchool =
  | 'Engineering'
  | 'Applied Sciences'
  | 'Environmental Tech'
  | 'General'
  | 'Management Sciences'
  | 'Management General';

interface CampusPlaceBase {
  id: string;
  campus: CampusId;
  name: string;
  school: CampusSchool;
  emoji: string;
  lat: number;
  lng: number;
  info: string;
}

interface CampusPlace extends CampusPlaceBase {
  corrected: boolean;
  accuracy: number | null;
}

interface PinOverride {
  lat: number;
  lng: number;
  accuracy: number | null;
  updatedAt: number;
}

const STORAGE_KEY = 'kenpoly_eng_campus_pins_v1';
const TEST_GATE_COORDS: [number, number] = [4.6685, 7.3715];
const ARRIVAL_METERS = 15;
const ROUTE_REFRESH_METERS = 10;
const ROUTE_REFRESH_MS = 6000;

const CAMPUS_META: Record<
  CampusId,
  {
    label: string;
    shortLabel: string;
    center: [number, number];
    zoom: number;
    schools: CampusSchool[];
    note: string;
  }
> = {
  engineering: {
    label: 'Engineering Campus',
    shortLabel: 'Engineering',
    center: [4.6695, 7.3715],
    zoom: 17,
    schools: ['Engineering', 'Applied Sciences', 'Environmental Tech', 'General'],
    note: 'Engineering Campus (formerly Government Technical College Bori), directly opposite Management Campus. Initial coordinates are estimated within 30–80m; Admin mode saves your real GPS locally on this device.',
  },
  management: {
    label: 'Management Campus',
    shortLabel: 'Management',
    center: [4.6685, 7.3690],
    zoom: 17,
    schools: ['Management Sciences', 'Management General'],
    note: 'Management Campus (formerly Teachers Training College), directly opposite Engineering Campus in Bori. Initial coordinates are estimated within 30–80m; Admin mode saves your real GPS locally on this device.',
  },
};

const SCHOOL_LABELS: Record<CampusSchool, string> = {
  Engineering: 'School of Engineering',
  'Applied Sciences': 'School of Applied Sciences',
  'Environmental Tech': 'School of Environmental Technology',
  General: 'General Places',
  'Management Sciences': 'School of Management Sciences',
  'Management General': 'General Places',
};

const DEFAULT_PLACES: CampusPlaceBase[] = [
  // ================= ENGINEERING CAMPUS (17 locations) =================
  // School of Engineering
  { id: 'civil-eng', campus: 'engineering', name: 'Civil Engineering', school: 'Engineering', emoji: '🏗️', lat: 4.6702, lng: 7.3722, info: 'ND & HND' },
  { id: 'electrical-eng', campus: 'engineering', name: 'Electrical / Electronic Engineering', school: 'Engineering', emoji: '⚡', lat: 4.6700, lng: 7.3712, info: 'Power & Machine / Telecom' },
  { id: 'mechanical-eng', campus: 'engineering', name: 'Mechanical Engineering', school: 'Engineering', emoji: '⚙️', lat: 4.6698, lng: 7.3720, info: 'Manufacturing / Power Plant + Workshop' },
  { id: 'chemical-eng', campus: 'engineering', name: 'Chemical Engineering', school: 'Engineering', emoji: '🧪', lat: 4.6696, lng: 7.3718, info: 'Department & Process Lab' },
  { id: 'welding-fab', campus: 'engineering', name: 'Welding & Fabrication', school: 'Engineering', emoji: '🔥', lat: 4.6694, lng: 7.3723, info: 'Workshop Area' },
  { id: 'industrial-safety', campus: 'engineering', name: 'Industrial Safety & Environmental Engineering', school: 'Engineering', emoji: '🦺', lat: 4.6697, lng: 7.3708, info: 'Safety & Environmental Engineering' },

  // School of Applied Sciences
  { id: 'computer-science', campus: 'engineering', name: 'Computer Science', school: 'Applied Sciences', emoji: '💻', lat: 4.6704, lng: 7.3709, info: 'ND & HND · Most Popular' },
  { id: 'slt', campus: 'engineering', name: 'Science Laboratory Technology (SLT)', school: 'Applied Sciences', emoji: '🔬', lat: 4.6705, lng: 7.3716, info: 'Bio / Chem / Physics' },
  { id: 'statistics', campus: 'engineering', name: 'Statistics', school: 'Applied Sciences', emoji: '📊', lat: 4.6701, lng: 7.3706, info: 'Applied Sciences' },

  // School of Environmental Technology
  { id: 'architecture', campus: 'engineering', name: 'Architecture', school: 'Environmental Tech', emoji: '🏛️', lat: 4.6692, lng: 7.3710, info: 'Design Studio & Department' },
  { id: 'estate-mgmt', campus: 'engineering', name: 'Estate Management', school: 'Environmental Tech', emoji: '🏢', lat: 4.6690, lng: 7.3714, info: 'Environmental Technology' },
  { id: 'surveying-gis', campus: 'engineering', name: 'Surveying & Geo-Informatics', school: 'Environmental Tech', emoji: '📐', lat: 4.6691, lng: 7.3720, info: 'Field Survey & GIS' },
  { id: 'urban-planning', campus: 'engineering', name: 'Urban & Regional Planning', school: 'Environmental Tech', emoji: '🗺️', lat: 4.6689, lng: 7.3707, info: 'Environmental Technology' },

  // General Places
  { id: 'campus-gate', campus: 'engineering', name: 'Engineering Campus Gate', school: 'General', emoji: '🚪', lat: 4.6685, lng: 7.3715, info: 'Main Entrance · Opposite Management Campus' },
  { id: 'admin-block', campus: 'engineering', name: 'Engineering Admin Block', school: 'General', emoji: '🏫', lat: 4.6700, lng: 7.3715, info: 'Campus Administration' },
  { id: 'eng-library', campus: 'engineering', name: 'Engineering Library', school: 'General', emoji: '📚', lat: 4.6699, lng: 7.3705, info: 'Study & Reference Library' },
  { id: 'convocation-arena', campus: 'engineering', name: 'Convocation Arena', school: 'General', emoji: '🎓', lat: 4.6706, lng: 7.3725, info: 'Events & Convocation Venue' },

  // ================= MANAGEMENT CAMPUS (10 locations) =================
  // School of Management Sciences
  { id: 'mgmt-accountancy', campus: 'management', name: 'Accountancy', school: 'Management Sciences', emoji: '💰', lat: 4.6688, lng: 7.3695, info: 'ND & HND' },
  { id: 'mgmt-banking-finance', campus: 'management', name: 'Banking and Finance', school: 'Management Sciences', emoji: '🏦', lat: 4.6686, lng: 7.3692, info: 'ND & HND' },
  { id: 'mgmt-bus-admin', campus: 'management', name: 'Business Administration & Management', school: 'Management Sciences', emoji: '💼', lat: 4.6690, lng: 7.3690, info: 'ND & HND' },
  { id: 'mgmt-marketing', campus: 'management', name: 'Marketing', school: 'Management Sciences', emoji: '📢', lat: 4.6684, lng: 7.3694, info: 'ND & HND' },
  { id: 'mgmt-mass-comm', campus: 'management', name: 'Mass Communication', school: 'Management Sciences', emoji: '🎙️', lat: 4.6689, lng: 7.3688, info: 'ND & HND' },
  { id: 'mgmt-otm', campus: 'management', name: 'Office Technology & Management (OTM)', school: 'Management Sciences', emoji: '⌨️', lat: 4.6685, lng: 7.3689, info: 'ND & HND' },
  { id: 'mgmt-insurance', campus: 'management', name: 'Insurance', school: 'Management Sciences', emoji: '🛡️', lat: 4.6683, lng: 7.3691, info: 'ND & HND' },
  { id: 'mgmt-pub-admin', campus: 'management', name: 'Public Administration', school: 'Management Sciences', emoji: '🏛️', lat: 4.6687, lng: 7.3686, info: 'ND & HND' },

  // Management General Places
  { id: 'mgmt-gate', campus: 'management', name: 'Management Campus Gate', school: 'Management General', emoji: '🚪', lat: 4.6680, lng: 7.3690, info: 'Main Entrance · Opposite Engineering Campus' },
  { id: 'mgmt-admin-block', campus: 'management', name: 'Management Admin Block', school: 'Management General', emoji: '🏢', lat: 4.6691, lng: 7.3693, info: 'Campus Administration' },
];

function loadPinOverrides(): Record<string, PinOverride> {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, PinOverride>) : {};
  } catch {
    return {};
  }
}

function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * (2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

function formatDistanceRemaining(meters: number | null): string {
  if (meters === null || !Number.isFinite(meters) || meters < 0) return 'Getting GPS...';
  if (meters < 1000) return `${Math.round(meters)}m remaining`;
  return `${(meters / 1000).toFixed(2)}km remaining`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function createEmojiPinIcon(emoji: string, selected: boolean, corrected: boolean): L.DivIcon {
  const bg = selected ? '#7C3AED' : '#FFFFFF';
  const border = selected ? '#FFFFFF' : corrected ? '#D97706' : '#7C3AED';
  const scale = selected ? 'transform:scale(1.15);' : '';
  return L.divIcon({
    className: '',
    iconSize: [36, 36],
    iconAnchor: [18, 18],
    popupAnchor: [0, -18],
    html: `<div style="width:36px;height:36px;border-radius:9999px;background:${bg};border:2.5px solid ${border};box-shadow:0 3px 10px rgba(124,58,237,0.34);display:flex;align-items:center;justify-content:center;font-size:17px;${scale}">${emoji}</div>`,
  });
}

function createUserDotIcon(): L.DivIcon {
  return L.divIcon({
    className: '',
    iconSize: [18, 18],
    iconAnchor: [9, 9],
    html: '<div style="width:18px;height:18px;border-radius:9999px;background:#2563EB;border:3px solid #FFFFFF;box-shadow:0 0 0 6px rgba(37,99,235,0.28),0 2px 6px rgba(0,0,0,0.26);"></div>',
  });
}

interface EngineeringCampusMapProps {
  onSwitchToBoriMap?: () => void;
}

export function EngineeringCampusMap({ onSwitchToBoriMap }: EngineeringCampusMapProps) {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markersRef = useRef<Record<string, L.Marker>>({});
  const routeLayerRef = useRef<L.LayerGroup | null>(null);
  const routingControlRef = useRef<L.Routing.Control | null>(null);
  const userMarkerRef = useRef<L.Marker | null>(null);
  const userCircleRef = useRef<L.Circle | null>(null);
  const watchIdRef = useRef<number | null>(null);
  const testTimerRef = useRef<number | null>(null);
  const lastRouteRef = useRef<{ coords: [number, number]; at: number } | null>(null);
  const followUserRef = useRef(true);
  const navigatingToRef = useRef<CampusPlace | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const [activeCampus, setActiveCampus] = useState<CampusId>('engineering');
  const [overrides, setOverrides] = useState<Record<string, PinOverride>>(() =>
    typeof window !== 'undefined' ? loadPinOverrides() : {},
  );
  const [adminMode, setAdminMode] = useState(false);
  const [testMode, setTestMode] = useState(false);
  const [activeSchool, setActiveSchool] = useState<'All' | CampusSchool>('All');
  const [query, setQuery] = useState('');
  const [selectedPlaceId, setSelectedPlaceId] = useState<string | null>(null);
  const [navigatingTo, setNavigatingTo] = useState<CampusPlace | null>(null);
  const [remainingMeters, setRemainingMeters] = useState<number | null>(null);
  const [routeLabel, setRouteLabel] = useState('OSRM walking route');
  const [followUser, setFollowUser] = useState(true);
  const [userCoords, setUserCoords] = useState<[number, number] | null>(null);
  const [statusNotice, setStatusNotice] = useState<{ text: string; isError: boolean; showRetry: boolean } | null>(null);
  const [arrivalPlace, setArrivalPlace] = useState<CampusPlace | null>(null);
  const [toast, setToast] = useState('');

  useEffect(() => {
    followUserRef.current = followUser;
  }, [followUser]);

  useEffect(() => {
    navigatingToRef.current = navigatingTo;
  }, [navigatingTo]);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(''), 3200);
  }, []);

  const allPlaces = useMemo<CampusPlace[]>(() => {
    return DEFAULT_PLACES.map((p) => {
      const ov = overrides[p.id];
      if (ov && typeof ov.lat === 'number' && typeof ov.lng === 'number') {
        return {
          ...p,
          lat: ov.lat,
          lng: ov.lng,
          corrected: true,
          accuracy: ov.accuracy ?? null,
        };
      }
      return { ...p, corrected: false, accuracy: null };
    });
  }, [overrides]);

  const campusPlaces = useMemo(
    () => allPlaces.filter((p) => p.campus === activeCampus),
    [activeCampus, allPlaces],
  );

  const placesRef = useRef<CampusPlace[]>(allPlaces);
  useEffect(() => {
    placesRef.current = allPlaces;
  }, [allPlaces]);

  const testModeRef = useRef(testMode);
  useEffect(() => {
    testModeRef.current = testMode;
  }, [testMode]);

  const saveOverrides = useCallback(
    (next: Record<string, PinOverride>) => {
      setOverrides(next);
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        showToast('Could not save pins to device storage.');
      }
    },
    [showToast],
  );

  const stopTestWalk = useCallback(() => {
    if (testTimerRef.current !== null) {
      window.clearInterval(testTimerRef.current);
      testTimerRef.current = null;
    }
  }, []);

  const stopWatch = useCallback(() => {
    stopTestWalk();
    if (watchIdRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
  }, [stopTestWalk]);

  const clearRoute = useCallback(() => {
    const map = mapRef.current;
    if (routingControlRef.current && map) {
      try {
        map.removeControl(routingControlRef.current);
      } catch {
        // ignore removal errors
      }
      routingControlRef.current = null;
    }
    routeLayerRef.current?.clearLayers();
    lastRouteRef.current = null;
  }, []);

  const stopNavigation = useCallback(() => {
    stopWatch();
    clearRoute();
    setNavigatingTo(null);
    setRemainingMeters(null);
    setFollowUser(true);
    setStatusNotice(null);
  }, [clearRoute, stopWatch]);

  const updateUserMarker = useCallback((lat: number, lng: number, accuracy?: number) => {
    const map = mapRef.current;
    if (!map) return;

    if (!userMarkerRef.current) {
      userMarkerRef.current = L.marker([lat, lng], {
        icon: createUserDotIcon(),
        zIndexOffset: 1000,
        title: 'Your Location',
      }).addTo(map);
    } else {
      userMarkerRef.current.setLatLng([lat, lng]);
    }

    if (accuracy && accuracy > 0) {
      const r = Math.min(accuracy, 150);
      if (!userCircleRef.current) {
        userCircleRef.current = L.circle([lat, lng], {
          radius: r,
          color: '#2563EB',
          fillColor: '#2563EB',
          fillOpacity: 0.14,
          weight: 1.4,
        }).addTo(map);
      } else {
        userCircleRef.current.setLatLng([lat, lng]);
        userCircleRef.current.setRadius(r);
      }
    }
  }, []);

  const drawWalkingRoute = useCallback((fromLat: number, fromLng: number, dest: CampusPlace) => {
    const map = mapRef.current;
    const layer = routeLayerRef.current;
    if (!map || !layer) return;

    lastRouteRef.current = { coords: [fromLat, fromLng], at: Date.now() };

    const drawFallback = () => {
      if (!navigatingToRef.current || navigatingToRef.current.id !== dest.id) return;
      layer.clearLayers();
      L.polyline(
        [
          [fromLat, fromLng],
          [dest.lat, dest.lng],
        ],
        {
          color: '#7C3AED',
          weight: 5,
          opacity: 0.88,
          dashArray: '8, 8',
        },
      ).addTo(layer);
      setRouteLabel(testModeRef.current ? 'Test From Gate (direct)' : 'Direct guide (low network)');
    };

    try {
      const hasRouting = Boolean((L as unknown as { Routing?: { control?: unknown; osrmv1?: unknown } }).Routing?.control);
      if (!hasRouting) {
        drawFallback();
        return;
      }

      if (routingControlRef.current) {
        routingControlRef.current.setWaypoints([
          L.latLng(fromLat, fromLng),
          L.latLng(dest.lat, dest.lng),
        ]);
        return;
      }

      const router = L.Routing.osrmv1({
        serviceUrl: 'https://router.project-osrm.org/route/v1',
        profile: 'walking',
        timeout: 8000,
      });

      const control = L.Routing.control({
        waypoints: [
          L.latLng(fromLat, fromLng),
          L.latLng(dest.lat, dest.lng),
        ],
        router,
        routeWhileDragging: false,
        addWaypoints: false,
        draggableWaypoints: false,
        fitSelectedRoutes: false,
        showAlternatives: false,
        show: false,
        createMarker: () => null,
        lineOptions: {
          extendToWaypoints: true,
          missingRouteTolerance: 1,
          styles: [
            { color: '#FFFFFF', opacity: 0.92, weight: 9 },
            { color: '#7C3AED', opacity: 0.96, weight: 5 },
          ],
        },
      } as L.Routing.RoutingControlOptions).addTo(map);

      control.on('routesfound', (evt: L.Routing.RoutingResultEvent) => {
        if (!navigatingToRef.current || navigatingToRef.current.id !== dest.id) return;
        layer.clearLayers();
        const route = evt.routes?.[0];
        if (route?.summary && typeof route.summary.totalDistance === 'number') {
          setRemainingMeters(route.summary.totalDistance);
        }
        setRouteLabel(testModeRef.current ? 'Test From Gate · OSRM walking' : 'OSRM walking route');
      });

      control.on('routingerror', () => {
        drawFallback();
      });

      routingControlRef.current = control;
    } catch {
      drawFallback();
    }
  }, []);

  const triggerArrival = useCallback(
    (place: CampusPlace) => {
      stopWatch();
      clearRoute();
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try {
          navigator.vibrate(200);
        } catch {
          // ignore
        }
      }
      setArrivalPlace(place);
    },
    [clearRoute, stopWatch],
  );

  const processCoords = useCallback(
    (lat: number, lng: number, accuracy?: number) => {
      setUserCoords([lat, lng]);
      setStatusNotice(null);
      updateUserMarker(lat, lng, accuracy);

      const activeDest = navigatingToRef.current;
      if (!activeDest) return;

      const latestDest = placesRef.current.find((p) => p.id === activeDest.id) || activeDest;
      const dist = haversineMeters(lat, lng, latestDest.lat, latestDest.lng);
      setRemainingMeters(dist);

      if (dist < ARRIVAL_METERS) {
        triggerArrival(latestDest);
        return;
      }

      if (followUserRef.current && mapRef.current) {
        mapRef.current.panTo([lat, lng], { animate: true, duration: 0.6 });
      }

      const last = lastRouteRef.current;
      const moved = last ? haversineMeters(last.coords[0], last.coords[1], lat, lng) : Infinity;
      const elapsed = last ? Date.now() - last.at : Infinity;
      if (!last || moved >= ROUTE_REFRESH_METERS || elapsed >= ROUTE_REFRESH_MS) {
        void drawWalkingRoute(lat, lng, latestDest);
      }
    },
    [drawWalkingRoute, triggerArrival, updateUserMarker],
  );

  const handlePositionUpdate = useCallback(
    (pos: GeolocationPosition) => {
      processCoords(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy);
    },
    [processCoords],
  );

  const handlePositionError = useCallback((err: GeolocationPositionError) => {
    let text = 'Location access is needed for live walking directions.';
    if (err.code === 1) {
      text = 'Location permission denied. Allow GPS in browser settings or turn on Test Mode.';
    } else if (err.code === 2) {
      text = 'GPS signal unavailable. Move outdoors and retry, or use Test Mode.';
    } else if (err.code === 3) {
      text = 'GPS timed out on low signal. Tap Allow GPS to retry.';
    }
    setStatusNotice({ text, isError: true, showRetry: true });
  }, []);

  const startNavigation = useCallback(
    (place: CampusPlace, forceTestFromGate = false) => {
      stopWatch();
      clearRoute();
      const useTestGate = forceTestFromGate || testModeRef.current;
      if (forceTestFromGate) {
        setTestMode(true);
      }
      setNavigatingTo(place);
      setSelectedPlaceId(place.id);
      setFollowUser(true);
      setRemainingMeters(null);
      setRouteLabel(useTestGate ? 'Test From Gate (4.6685, 7.3715)' : 'OSRM walking route');

      // Test From Gate: always simulate starting at Engineering Gate (4.6685, 7.3715)
      if (useTestGate) {
        const startLat = TEST_GATE_COORDS[0];
        const startLng = TEST_GATE_COORDS[1];

        let step = 0;
        const totalSteps = 12;
        navigatingToRef.current = place;
        processCoords(startLat, startLng, 10);
        drawWalkingRoute(startLat, startLng, place);
        mapRef.current?.fitBounds(
          L.latLngBounds([[startLat, startLng], [place.lat, place.lng]]),
          { padding: [54, 54], maxZoom: 18 },
        );

        testTimerRef.current = window.setInterval(() => {
          step += 1;
          const t = Math.min(1, step / totalSteps);
          const nextLat = startLat + (place.lat - startLat) * t;
          const nextLng = startLng + (place.lng - startLng) * t;
          processCoords(nextLat, nextLng, 8);
          if (t >= 1) {
            stopTestWalk();
          }
        }, 1100);
        return;
      }

      if (!navigator.geolocation) {
        setStatusNotice({
          text: 'GPS is not supported in this browser. Tap Test From Gate to preview navigation.',
          isError: true,
          showRetry: false,
        });
        mapRef.current?.setView([place.lat, place.lng], 18);
        return;
      }

      navigatingToRef.current = place;
      if (userCoords) {
        const dist = haversineMeters(userCoords[0], userCoords[1], place.lat, place.lng);
        setRemainingMeters(dist);
        if (dist < ARRIVAL_METERS) {
          triggerArrival(place);
          return;
        }
        drawWalkingRoute(userCoords[0], userCoords[1], place);
        mapRef.current?.fitBounds(
          L.latLngBounds([userCoords, [place.lat, place.lng]]),
          { padding: [54, 54], maxZoom: 18 },
        );
      } else {
        mapRef.current?.setView([place.lat, place.lng], 18);
      }

      watchIdRef.current = navigator.geolocation.watchPosition(
        handlePositionUpdate,
        handlePositionError,
        { enableHighAccuracy: true, maximumAge: 2000, timeout: 15000 },
      );
    },
    [clearRoute, drawWalkingRoute, handlePositionError, handlePositionUpdate, processCoords, stopTestWalk, stopWatch, triggerArrival, userCoords],
  );

  const correctPinToCurrentGps = useCallback(
    (place: CampusPlace) => {
      if (!navigator.geolocation) {
        showToast('GPS is not supported on this device.');
        return;
      }
      showToast(`Reading high-accuracy GPS for ${place.name}...`);
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const nextOverrides: Record<string, PinOverride> = {
            ...overrides,
            [place.id]: {
              lat: Number(pos.coords.latitude.toFixed(6)),
              lng: Number(pos.coords.longitude.toFixed(6)),
              accuracy: pos.coords.accuracy ?? null,
              updatedAt: Date.now(),
            },
          };
          saveOverrides(nextOverrides);
          updateUserMarker(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy);
          mapRef.current?.setView([pos.coords.latitude, pos.coords.longitude], 19);
          showToast(`Saved real GPS pin for ${place.name}!`);
        },
        (err) => {
          showToast(
            err.code === 1
              ? 'Location permission denied. Allow GPS first.'
              : 'Could not read GPS signal. Try outdoors.',
          );
        },
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
      );
    },
    [overrides, saveOverrides, showToast, updateUserMarker],
  );

  const buildPopupHtml = useCallback((place: CampusPlace, isAdmin: boolean) => {
    const pinNote = place.corrected
      ? `GPS corrected pin${place.accuracy ? ` (±${Math.round(place.accuracy)}m)` : ''}`
      : 'Estimated satellite pin';
    return `
      <div style="padding:12px 13px;min-width:215px;max-width:265px;font-family:inherit;color:#111111;">
        <div style="font-size:14px;font-weight:800;margin-bottom:2px;">${escapeHtml(`${place.emoji} ${place.name}`)}</div>
        <div style="font-size:11px;color:#7C3AED;font-weight:700;margin-bottom:4px;">${escapeHtml(SCHOOL_LABELS[place.school])}</div>
        <div style="font-size:12px;color:#2D2638;margin-bottom:6px;">${escapeHtml(place.info)}</div>
        <div style="font-size:11px;color:#4B4458;margin-bottom:10px;font-variant-numeric:tabular-nums;">${pinNote} · ${place.lat.toFixed(5)}, ${place.lng.toFixed(5)}</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" data-eng-action="navigate" data-id="${place.id}" style="flex:1;min-height:38px;padding:0 12px;border-radius:10px;border:0;background:#7C3AED;color:#FFFFFF;font-size:12px;font-weight:700;cursor:pointer;">Navigate Here</button>
          ${
            isAdmin
              ? `<button type="button" data-eng-action="correct" data-id="${place.id}" style="min-height:38px;padding:0 10px;border-radius:10px;border:1px solid #D97706;background:#FEF3C7;color:#92400E;font-size:12px;font-weight:700;cursor:pointer;">Correct Pin</button>`
              : ''
          }
        </div>
      </div>
    `;
  }, []);

  // Initialize Leaflet map once
  useEffect(() => {
    const container = mapContainerRef.current;
    if (!container || mapRef.current) return;

    const initial = CAMPUS_META.engineering;
    const map = L.map(container, {
      center: initial.center,
      zoom: initial.zoom,
      zoomControl: false,
      maxZoom: 20,
      minZoom: 13,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 20,
      crossOrigin: true,
    }).addTo(map);

    routeLayerRef.current = L.layerGroup().addTo(map);

    map.on('dragstart', () => {
      if (navigatingToRef.current && followUserRef.current) {
        setFollowUser(false);
      }
    });

    map.on('popupopen', (evt) => {
      const el = evt.popup.getElement();
      if (!el) return;
      const navBtn = el.querySelector<HTMLButtonElement>('[data-eng-action="navigate"]');
      const fixBtn = el.querySelector<HTMLButtonElement>('[data-eng-action="correct"]');
      if (navBtn) {
        navBtn.onclick = () => {
          const id = navBtn.getAttribute('data-id');
          const p = placesRef.current.find((item) => item.id === id);
          if (p) {
            map.closePopup();
            startNavigation(p);
          }
        };
      }
      if (fixBtn) {
        fixBtn.onclick = () => {
          const id = fixBtn.getAttribute('data-id');
          const p = placesRef.current.find((item) => item.id === id);
          if (p) {
            map.closePopup();
            correctPinToCurrentGps(p);
          }
        };
      }
    });

    mapRef.current = map;

    return () => {
      stopWatch();
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      map.remove();
      mapRef.current = null;
      markersRef.current = {};
      userMarkerRef.current = null;
      userCircleRef.current = null;
      routeLayerRef.current = null;
    };
  }, [correctPinToCurrentGps, startNavigation, stopWatch]);

  // Show ONLY markers belonging to the active campus
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const visibleIds = new Set(campusPlaces.map((p) => p.id));

    for (const [id, marker] of Object.entries(markersRef.current)) {
      if (!visibleIds.has(id)) {
        map.removeLayer(marker);
        delete markersRef.current[id];
      }
    }

    for (const place of campusPlaces) {
      const isSelected = selectedPlaceId === place.id || navigatingTo?.id === place.id;
      const existing = markersRef.current[place.id];
      const icon = createEmojiPinIcon(place.emoji, isSelected, place.corrected);
      const html = buildPopupHtml(place, adminMode);

      if (existing) {
        existing.setLatLng([place.lat, place.lng]);
        existing.setIcon(icon);
        existing.setPopupContent(html);
      } else {
        const marker = L.marker([place.lat, place.lng], {
          icon,
          title: place.name,
        }).addTo(map);
        marker.bindPopup(html);
        marker.on('click', () => {
          setSelectedPlaceId(place.id);
        });
        markersRef.current[place.id] = marker;
      }
    }
  }, [adminMode, buildPopupHtml, campusPlaces, navigatingTo?.id, selectedPlaceId]);

  const handleSwitchCampus = useCallback(
    (nextCampus: CampusId) => {
      if (nextCampus === activeCampus) return;
      stopNavigation();
      setActiveCampus(nextCampus);
      setActiveSchool('All');
      setSelectedPlaceId(null);
      setQuery('');
      const meta = CAMPUS_META[nextCampus];
      mapRef.current?.setView(meta.center, meta.zoom, { animate: true });
      showToast(`Switched to ${meta.label}`);
    },
    [activeCampus, showToast, stopNavigation],
  );

  const currentMeta = CAMPUS_META[activeCampus];

  const filteredPlaces = useMemo(() => {
    const q = query.trim().toLowerCase();
    return campusPlaces.filter((p) => {
      if (activeSchool !== 'All' && p.school !== activeSchool) return false;
      if (!q) return true;
      return `${p.name} ${p.info} ${p.school} ${SCHOOL_LABELS[p.school]}`.toLowerCase().includes(q);
    });
  }, [activeSchool, campusPlaces, query]);

  const handleFollowRecenter = () => {
    setFollowUser(true);
    if (testMode) {
      const target = navigatingTo ?? campusPlaces[0];
      if (target) startNavigation(target);
      return;
    }
    if (!navigator.geolocation) {
      showToast('GPS not supported.');
      return;
    }
    if (userCoords && mapRef.current) {
      mapRef.current.setView(userCoords, 18, { animate: true });
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        handlePositionUpdate(pos);
        mapRef.current?.setView([pos.coords.latitude, pos.coords.longitude], 18, { animate: true });
      },
      handlePositionError,
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 3000 },
    );
  };

  const handleExportPins = () => {
    const json = JSON.stringify(
      allPlaces.map((p) => ({
        id: p.id,
        campus: p.campus,
        name: p.name,
        school: p.school,
        lat: p.lat,
        lng: p.lng,
        corrected: p.corrected,
      })),
      null,
      2,
    );
    if (navigator.clipboard?.writeText) {
      navigator.clipboard
        .writeText(json)
        .then(() => showToast('Updated coordinates copied!'))
        .catch(() => showToast('Could not copy coordinates.'));
    } else {
      showToast('Clipboard not supported in this browser.');
    }
  };

  const handleResetPins = () => {
    if (Object.keys(overrides).length === 0) {
      showToast('No corrected pins to reset.');
      return;
    }
    saveOverrides({});
    showToast('Reset all pins to default estimated coordinates.');
  };

  return (
    <section className="bg-white dark:bg-[#161221] border-b sm:border sm:rounded-2xl border-[#EDE9FE] dark:border-[#2C2342] overflow-hidden">
      {/* Purple Header */}
      <div className="bg-[#7C3AED] text-white px-4 py-3 flex items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-white/20 flex items-center justify-center shrink-0">
            <Compass size={19} />
          </div>
          <div className="min-w-0">
            <h1 className="font-display text-base font-extrabold truncate text-white">
              Bori Map - 2 Campuses
            </h1>
            <p className="text-[11px] text-purple-100 truncate">
              Kenpoly Bori - Engineering + Management - {allPlaces.length} locations
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              const next = !adminMode;
              setAdminMode(next);
              showToast(next ? 'Admin Correction Mode ON' : 'Admin Correction Mode OFF');
            }}
            aria-pressed={adminMode}
            className={`min-h-[38px] px-3 rounded-xl text-xs font-bold inline-flex items-center gap-1 cursor-pointer transition-colors border ${
              adminMode
                ? 'bg-[#5B21B6] text-white border-white shadow-sm'
                : 'bg-[#7C3AED] text-white border-white/45 hover:bg-[#6D28D9]'
            }`}
          >
            <ShieldCheck size={14} />
            <span>Admin</span>
          </button>
        </div>
      </div>

      {/* Campus Switcher (Engineering Campus / Management Campus) + Actions */}
      <div className="px-4 py-2.5 bg-white dark:bg-[#1B1529] border-b border-[#EDE9FE] dark:border-[#2C2342] space-y-2">
        <div
          className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#FAF8FF] dark:bg-[#161221] border border-[#DDD6FE] dark:border-[#2C2342]"
          role="tablist"
          aria-label="Select Kenpoly Bori campus"
        >
          {(['engineering', 'management'] as CampusId[]).map((campusKey) => {
            const isActive = activeCampus === campusKey;
            const count = allPlaces.filter((p) => p.campus === campusKey).length;
            return (
              <button
                key={campusKey}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => handleSwitchCampus(campusKey)}
                className={`min-h-[40px] px-2.5 rounded-lg text-xs font-extrabold transition-colors cursor-pointer truncate ${
                  isActive
                    ? 'bg-[#7C3AED] text-white shadow-sm'
                    : 'bg-white dark:bg-[#1B1529] text-[#5B21B6] dark:text-[#C4B5FD] hover:bg-[#EDE9FE]'
                }`}
              >
                {CAMPUS_META[campusKey].label} ({count})
              </button>
            );
          })}
        </div>

        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => {
                if (testMode && navigatingTo) {
                  stopNavigation();
                  setTestMode(false);
                  showToast('Test From Gate stopped. Using real GPS.');
                  return;
                }
                const target =
                  navigatingTo ??
                  campusPlaces.find((p) => p.id === 'computer-science') ??
                  campusPlaces.find((p) => p.id === 'mgmt-accountancy') ??
                  campusPlaces[0];
                if (target) {
                  startNavigation(target, true);
                  showToast(`Testing from Gate (4.6685, 7.3715) to ${target.name}`);
                }
              }}
              aria-pressed={testMode}
              className={`min-h-[36px] px-3 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer border transition-colors ${
                testMode
                  ? 'bg-[#7C3AED] text-white border-[#7C3AED]'
                  : 'bg-[#FAF8FF] dark:bg-[#231B36] text-[#5B21B6] dark:text-[#C4B5FD] border-[#DDD6FE] dark:border-[#34294D] hover:bg-[#EDE9FE]'
              }`}
            >
              <FlaskConical size={13} />
              <span>{testMode ? 'Stop Test' : 'Test From Gate'}</span>
            </button>

            {onSwitchToBoriMap && (
              <button
                type="button"
                onClick={onSwitchToBoriMap}
                className="min-h-[36px] px-3 rounded-lg text-xs font-bold border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#161221] text-[#5B21B6] dark:text-[#C4B5FD] hover:bg-[#EDE9FE] cursor-pointer"
              >
                Wider Bori Map
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <a
              href="/bori-map-engineering.html"
              download="index.html"
              className="min-h-[36px] px-3 rounded-lg bg-[#7C3AED] hover:bg-[#6D28D9] text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
            >
              <Download size={13} />
              <span>Download HTML</span>
            </a>
            <a
              href="/bori-map-engineering.html"
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Open standalone campus map"
              className="min-h-[36px] min-w-[36px] rounded-lg border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#161221] text-[#7C3AED] dark:text-[#A855F7] hover:bg-[#EDE9FE] inline-flex items-center justify-center"
            >
              <ExternalLink size={14} />
            </a>
          </div>
        </div>
      </div>

      {/* Live Navigation Top Bar */}
      {navigatingTo && (
        <div className="bg-[#5B21B6] text-white px-4 py-2.5 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-extrabold truncate">Going to {navigatingTo.name}</p>
            <p className="text-xs text-purple-100 tabular-nums">
              {formatDistanceRemaining(remainingMeters)} · {routeLabel}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              stopNavigation();
              showToast('Navigation stopped.');
            }}
            className="min-h-[42px] px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-extrabold shrink-0 cursor-pointer"
          >
            Stop
          </button>
        </div>
      )}

      {/* Admin Correction Mode Banner */}
      {adminMode && (
        <div className="bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-800 px-4 py-2 flex items-center justify-between gap-2 flex-wrap">
          <span className="text-xs font-semibold text-amber-900 dark:text-amber-200">
            Admin Mode: Stand in front of a building and tap Correct Pin to save real GPS.
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleExportPins}
              className="min-h-[34px] px-2.5 rounded-lg border border-amber-500 bg-white dark:bg-[#161221] text-amber-900 dark:text-amber-200 text-xs font-bold cursor-pointer"
            >
              Copy JSON
            </button>
            <button
              type="button"
              onClick={handleResetPins}
              className="min-h-[34px] px-2.5 rounded-lg border border-amber-500 bg-white dark:bg-[#161221] text-amber-900 dark:text-amber-200 text-xs font-bold cursor-pointer"
            >
              Reset Pins
            </button>
          </div>
        </div>
      )}

      {/* Search Bar & School Filters */}
      <div className="px-4 py-3 border-b border-[#EDE9FE] dark:border-[#2C2342] bg-white dark:bg-[#161221] space-y-2.5">
        <div className="relative">
          <Search
            size={16}
            className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#7C3AED] dark:text-[#A855F7] pointer-events-none"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Search ${currentMeta.label}...`}
            aria-label={`Search department on ${currentMeta.label}`}
            className="w-full min-h-[44px] pl-10 pr-10 rounded-xl border border-[#DDD6FE] dark:border-[#34294D] bg-white dark:bg-[#1B1529] text-[#111111] dark:text-white placeholder:text-[#6B6280] dark:placeholder:text-[#9D92B3] focus:outline-none focus:ring-2 focus:ring-[#7C3AED]"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear search"
              className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[38px] min-h-[38px] flex items-center justify-center text-[#5B21B6] cursor-pointer"
            >
              <X size={16} />
            </button>
          )}
        </div>

        {/* School Filter Controls */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {(['All', ...currentMeta.schools] as const).map((school) => {
            const active = activeSchool === school;
            const displayLabel =
              school === 'Management General' ? 'General' : school;
            return (
              <button
                key={school}
                type="button"
                onClick={() => setActiveSchool(school)}
                className={`min-h-[36px] px-3 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer transition-colors border ${
                  active
                    ? 'bg-[#7C3AED] text-white border-[#7C3AED]'
                    : 'bg-white dark:bg-[#231B36] text-[#5B21B6] dark:text-[#C4B5FD] border-[#DDD6FE] dark:border-[#34294D] hover:bg-[#EDE9FE]'
                }`}
              >
                {displayLabel}
              </button>
            );
          })}
        </div>

        {statusNotice && (
          <div
            role="status"
            className={`rounded-xl px-3 py-2 text-xs font-semibold flex items-center justify-between gap-2 ${
              statusNotice.isError
                ? 'bg-red-50 text-red-700 border border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-900'
                : 'bg-[#EDE9FE] text-[#5B21B6] border border-[#DDD6FE]'
            }`}
          >
            <span>{statusNotice.text}</span>
            {statusNotice.showRetry && (
              <button
                type="button"
                onClick={handleFollowRecenter}
                className="min-h-[34px] px-3 rounded-lg bg-[#7C3AED] text-white text-xs font-bold shrink-0 cursor-pointer"
              >
                Allow GPS
              </button>
            )}
          </div>
        )}
      </div>

      {/* Interactive Map Viewport */}
      <div className="relative w-full h-[360px] sm:h-[420px] bg-[#F3EFFA]">
        <div ref={mapContainerRef} className="w-full h-full z-10" />

        <div className="absolute right-3 bottom-4 z-20 flex flex-col gap-2">
          <button
            type="button"
            onClick={handleFollowRecenter}
            aria-label="Follow my GPS location"
            className={`w-11 h-11 rounded-xl shadow-md flex items-center justify-center cursor-pointer border ${
              followUser
                ? 'bg-[#7C3AED] text-white border-[#7C3AED]'
                : 'bg-white text-[#7C3AED] border-[#DDD6FE]'
            }`}
          >
            <Crosshair size={19} />
          </button>
          <button
            type="button"
            onClick={() => mapRef.current?.setView(currentMeta.center, currentMeta.zoom, { animate: true })}
            aria-label={`Center on ${currentMeta.label}`}
            className="w-11 h-11 rounded-xl bg-white text-[#7C3AED] border border-[#DDD6FE] shadow-md flex items-center justify-center cursor-pointer"
          >
            <RotateCcw size={18} />
          </button>
        </div>
      </div>

      {/* Searchable Grouped Department List */}
      <div className="p-4 space-y-4 max-h-[460px] overflow-y-auto bg-white dark:bg-[#161221]">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-sm font-extrabold text-[#111111] dark:text-white">
            {currentMeta.label} Places
          </h2>
          <span className="text-xs text-[#4B4458] dark:text-[#B8AECB] tabular-nums">
            {filteredPlaces.length} {filteredPlaces.length === 1 ? 'location' : 'locations'}
          </span>
        </div>

        {filteredPlaces.length === 0 ? (
          <p className="py-8 text-center text-sm text-[#4B4458] dark:text-[#B8AECB]">
            No department matches &ldquo;{query}&rdquo;.
          </p>
        ) : (
          currentMeta.schools.map((schoolKey) => {
            const group = filteredPlaces.filter((p) => p.school === schoolKey);
            if (group.length === 0) return null;
            return (
              <div key={schoolKey} className="space-y-1">
                <div className="flex items-center justify-between pb-1.5 border-b border-[#EDE9FE] dark:border-[#2C2342]">
                  <h3 className="text-xs font-extrabold text-[#7C3AED] dark:text-[#A855F7]">
                    {SCHOOL_LABELS[schoolKey]}
                  </h3>
                  <span className="text-[11px] text-[#4B4458] dark:text-[#B8AECB] tabular-nums">
                    {group.length}
                  </span>
                </div>

                {group.map((place) => {
                  const dist = userCoords
                    ? haversineMeters(userCoords[0], userCoords[1], place.lat, place.lng)
                    : null;
                  const distLabel =
                    dist !== null
                      ? dist < 1000
                        ? ` · ${Math.round(dist)}m away`
                        : ` · ${(dist / 1000).toFixed(2)}km away`
                      : '';
                  return (
                    <div
                      key={place.id}
                      className="flex items-center gap-2.5 py-2.5 border-b border-[#F3EFFA] dark:border-[#241D35]"
                    >
                      <button
                        type="button"
                        onClick={() => startNavigation(place)}
                        className="flex items-center gap-3 flex-1 min-w-0 text-left min-h-[44px] cursor-pointer"
                      >
                        <span className="w-10 h-10 rounded-xl bg-[#EDE9FE] dark:bg-[#2E2347] flex items-center justify-center text-lg shrink-0">
                          {place.emoji}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-bold text-[#111111] dark:text-white truncate">
                            {place.name}
                          </p>
                          <p className="text-xs text-[#4B4458] dark:text-[#B8AECB] truncate tabular-nums">
                            {place.info}
                            {distLabel}
                            {place.corrected ? ' · GPS Fixed' : ' · Estimated'}
                          </p>
                        </div>
                      </button>

                      {adminMode ? (
                        <button
                          type="button"
                          onClick={() => correctPinToCurrentGps(place)}
                          className="min-h-[40px] px-3 rounded-xl border border-amber-500 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 text-xs font-bold inline-flex items-center gap-1 shrink-0 cursor-pointer"
                        >
                          <MapPin size={13} />
                          <span>Correct Pin</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => startNavigation(place)}
                          className="min-h-[40px] px-3 rounded-xl bg-[#7C3AED] hover:bg-[#5B21B6] text-white text-xs font-extrabold inline-flex items-center gap-1 shrink-0 cursor-pointer transition-colors"
                        >
                          <Navigation size={13} />
                          <span>Go</span>
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })
        )}

        <p className="text-[11px] text-[#4B4458] dark:text-[#9D92B3] leading-relaxed">
          {currentMeta.note}
        </p>
      </div>

      {/* Arrival Modal */}
      {arrivalPlace && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => {
            setArrivalPlace(null);
            stopNavigation();
          }}
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-5"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-3xl bg-white dark:bg-[#161221] border border-[#EDE9FE] dark:border-[#2C2342] p-6 text-center space-y-3 shadow-2xl"
          >
            <div className="w-16 h-16 rounded-full bg-[#EDE9FE] text-3xl flex items-center justify-center mx-auto">
              🎉
            </div>
            <h2 className="font-display text-xl font-extrabold text-[#5B21B6] dark:text-[#C4B5FD]">
              You have arrived at {arrivalPlace.name} 🎉
            </h2>
            <p className="text-sm text-[#4B4458] dark:text-[#B8AECB]">
              Live tracking stopped automatically because you are within 15 meters of your destination.
            </p>
            <button
              type="button"
              onClick={() => {
                setArrivalPlace(null);
                stopNavigation();
              }}
              className="w-full min-h-[48px] rounded-xl bg-[#7C3AED] hover:bg-[#5B21B6] text-white text-sm font-extrabold cursor-pointer"
            >
              Done
            </button>
          </div>
        </div>
      )}

      {/* Toast */}
      {toast && (
        <div
          role="status"
          className="fixed bottom-20 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-xl bg-[#5B21B6] text-white text-xs font-bold shadow-lg max-w-[calc(100vw-32px)] text-center"
        >
          {toast}
        </div>
      )}
    </section>
  );
}
