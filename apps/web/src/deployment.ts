declare const __PUBLIC_LAB__: boolean;
export const isPublicLab = typeof __PUBLIC_LAB__ !== 'undefined' && __PUBLIC_LAB__;
export const labHome = import.meta.env.BASE_URL;
export const labLink = (params: Record<string, string>) => labHome + '?' + new URLSearchParams(params);

export const paperExamples: Record<string, { id: string; label: string; description: string }> = {
  spatial_projectile: { id: 'paper-rebound', label: 'Compare horizontal drive',
    description: 'Keep the launch and restitution fixed. Compare the current drive with zero acceleration along x.' },
  spatial_springs: { id: 'paper-springs', label: 'Compare coupling stiffness',
    description: 'Change coupling stiffness from 4 to 19 N/m and inspect the two normal frequencies.' },
  spherical_pendulum: { id: 'paper-pendulum', label: 'Compare spatial and planar swings',
    description: 'Keep the rod and initial tilt fixed. Remove the transverse launch speed in the second trial.' },
  spatial_incline: { id: 'paper-incline', label: 'Compare bottom and side exits',
    description: 'Change the lateral launch speed from 0.23 to 2.20 m/s. Check which ramp edge is reached first.' },
};
