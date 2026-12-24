// The stored SceneSpec stays portable across visual themes.
export const crimson = '#a51c35';
export const graphite = '#555555';
export const curveColors = [crimson, graphite, '#77152a', '#8d8d8d', '#c05c6c', '#303030'];

export function trialColor(index: number, count: number) {
  return count === 1 || index > 0 ? crimson : graphite;
}

export function materialColor(id: string, trial: string) {
  switch (id) {
    case 'bob':
    case 'ball':
    case 'block':
    case 'mass1':
      return trial;
    case 'car1':
    case 'spring_coupling':
    case 'coupling':
      return crimson;
    case 'wall_left':
    case 'wall_right':
      return '#a7a7a7';
    case 'string':
    case 'pivot':
      return '#353535';
    default:
      return graphite;
  }
}
