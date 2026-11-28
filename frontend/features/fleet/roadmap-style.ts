import { mapTokens } from "@/components/ui/map-tokens";
import type { ExpressionSpecification, LayerSpecification, StyleSpecification } from "maplibre-gl";
import { convertFilter } from "@maplibre/maplibre-gl-style-spec";
import type { Locale } from "@/lib/i18n";

// Cartographic colors belong to the basemap, independently of the application's theme.
const landColors: Readonly<Record<string, string>> = {
  park: mapTokens.park,
  landcover_wood: mapTokens.wood,
  landcover_grass: mapTokens.grass,
  landcover_wetland: mapTokens.wetland,
  landuse_pitch: mapTokens.park,
  landuse_track: mapTokens.grass,
  landuse_cemetery: mapTokens.grass,
  landuse_residential: mapTokens.residential,
  water: mapTokens.water,
  building: mapTokens.building,
};

/** OD-23: apply to every provider, including configured styles, before first render. */
export function settlementMapStyle(style: StyleSpecification): StyleSpecification {
  const settlements = ["city", "town", "village", "hamlet", "suburb", "neighbourhood", "isolated_dwelling"];
  return { ...style, layers: style.layers.flatMap((layer): LayerSpecification[] => {
    if (layer.id === "natural_earth") return [];
    // Raster tiles can bake names into pixels, so they cannot satisfy OD-23.
    if (layer.type === "raster") throw new Error("Raster map labels cannot be filtered");
    if (layer.type !== "symbol" || !layer.layout?.["text-field"]) return [layer];
    const source = layer["source-layer"] ?? "";
    if (/(?:^|[_-])(country|state|continent|province|region|county)(?:[_-]|$)/i.test(layer.id)) return [];
    if (["place", "place_label", "settlement", "settlement_label", "neighbourhood"].includes(source)) {
      const kind: ExpressionSpecification = source === "place_label" ? ["coalesce", ["get", "class"], ["get", "type"]] : ["get", "class"];
      const allowed: ExpressionSpecification = ["match", kind, settlements, true, false];
      return [{ ...layer, filter: layer.filter ? ["all", convertFilter(layer.filter), allowed] : allowed }];
    }
    // Known road schemas carry street names and route references. Unknown text
    // schemas may contain administrative names; retain their geometry, not text.
    return ["transportation_name", "road", "road_label"].includes(source) ? [layer] : [];
  }) };
}

function referencesName(value: unknown): boolean {
  if (typeof value === "string") return /^\{name(?::[\w-]+|_[\w-]+)?\}$/.test(value);
  if (!Array.isArray(value)) return false;
  if (value[0] === "get" && typeof value[1] === "string" && /^name(?::[\w-]+|_[\w-]+)?$/.test(value[1])) return true;
  return value.some(referencesName);
}

function roadmapLayer(layer: LayerSpecification, locale: Locale): LayerSpecification {
  if (layer.type === "background") return { ...layer, paint: { ...layer.paint, "background-color": mapTokens.background } };
  if (layer.type === "fill" && landColors[layer.id]) return { ...layer, paint: { ...layer.paint, "fill-color": landColors[layer.id] } };
  if (layer.type === "line") {
    if (layer["source-layer"] === "waterway") return { ...layer, paint: { ...layer.paint, "line-color": mapTokens.water } };
    // Keep the provider's widths, casing, tunnel dashes and rail symbology.
    if (/^(road|bridge|tunnel)_/.test(layer.id) && layer["source-layer"] === "transportation" && !/rail/.test(layer.id)) {
      return { ...layer, paint: { ...layer.paint, "line-color": layer.id.endsWith("_casing") ? mapTokens.roadCasing : mapTokens.road } };
    }
  }
  if (layer.type === "symbol" && referencesName(layer.layout?.["text-field"])) {
    // OpenMapTiles may omit an Arabic/English translation. Retain real local names.
    const names = locale === "ar"
      ? ["name:ar", "name", "name:nonlatin", "name:latin", "name_en"]
      : ["name:en", "name", "name_en", "name:latin", "name:nonlatin"];
    const text: ExpressionSpecification = ["coalesce", ...names.map((name): ExpressionSpecification => ["get", name])];
    return { ...layer, layout: { ...layer.layout, "text-field": text } };
  }
  return layer;
}

/** Adapt only the selected Liberty style; caller leaves custom provider styles alone. */
export function localizeRoadmapStyle(style: StyleSpecification, locale: Locale): StyleSpecification {
  return {
    ...style,
    // Flat roadmap at every zoom; no low-zoom shaded-relief raster.
    layers: settlementMapStyle(style).layers.filter(layer => layer.id !== "natural_earth").flatMap((layer): LayerSpecification[] => {
      const styled = roadmapLayer(layer, locale);
      if (layer.id !== "landcover_grass" || layer.type !== "fill" || style.layers.some(candidate => candidate.id === "landcover_farmland")) return [styled];
      // Liberty omits farmland; OpenMapTiles exposes it in the landcover layer.
      return [styled, {
        ...layer, id: "landcover_farmland", filter: ["==", ["get", "class"], "farmland"],
        paint: { ...layer.paint, "fill-color": mapTokens.grass, "fill-opacity": 0.55 },
      }];
    }),
  };
}
