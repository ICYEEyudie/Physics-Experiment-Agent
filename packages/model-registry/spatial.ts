export const SPATIAL_MODELS = ['spatial_projectile', 'spatial_springs', 'spherical_pendulum', 'spatial_incline'] as const;
export const isSpatialModel = (id: string) => (SPATIAL_MODELS as readonly string[]).includes(id);

export const trackedObjects: Record<string, readonly string[]> = {
  spatial_projectile: ['ball'],
  spatial_springs: ['mass1', 'mass2'],
  spherical_pendulum: ['bob'],
  spatial_incline: ['block'],
};
