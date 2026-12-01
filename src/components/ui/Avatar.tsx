import React from 'react';
import { hueOf, initials } from '../../utils/format';

const Avatar: React.FC<{ name: string; size?: 'sm' | 'lg' }> = ({ name, size }) => (
  <span className={`av ${size || ''} ${hueOf(name || '')}`} aria-hidden="true">
    {initials(name)}
  </span>
);

export default Avatar;
