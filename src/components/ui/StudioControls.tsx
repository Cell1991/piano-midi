import React from 'react';
import * as Switch from '@radix-ui/react-switch';
import * as Slider from '@radix-ui/react-slider';

interface GallerySwitchProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  ariaLabel?: string;
}

/**
 * Tactile Minimal Clean toggle switch powered by Radix UI.
 * Replaces native HTML checkboxes with crisp keyboard-accessible studio switches.
 */
export const GallerySwitch: React.FC<GallerySwitchProps> = ({
  checked,
  onCheckedChange,
  ariaLabel,
}) => (
  <Switch.Root
    checked={checked}
    onCheckedChange={onCheckedChange}
    aria-label={ariaLabel}
    className="relative inline-flex h-[22px] w-[38px] shrink-0 cursor-pointer items-center rounded-full bg-[#DDDAD3] p-[2px] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#161614]/30 data-[state=checked]:bg-[#161614]"
  >
    <Switch.Thumb className="block h-[18px] w-[18px] rounded-full bg-white shadow-[0_1px_2px_rgba(0,0,0,0.22)] transition-transform duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] data-[state=checked]:translate-x-[16px]" />
  </Switch.Root>
);

interface GallerySliderProps {
  value: number;
  min: number;
  max: number;
  step?: number;
  onValueChange: (value: number) => void;
  ariaLabel?: string;
  className?: string;
}

/**
 * Precision hairline range slider powered by Radix UI.
 */
export const GallerySlider: React.FC<GallerySliderProps> = ({
  value,
  min,
  max,
  step = 1,
  onValueChange,
  ariaLabel,
  className = '',
}) => (
  <Slider.Root
    value={[value]}
    min={min}
    max={max}
    step={step}
    onValueChange={(vals) => {
      if (vals[0] !== undefined) onValueChange(vals[0]);
    }}
    aria-label={ariaLabel}
    className={`relative flex h-5 w-full touch-none select-none items-center ${className}`}
  >
    <Slider.Track className="relative h-[3px] grow overflow-hidden rounded-full bg-[#E3E0D9]">
      <Slider.Range className="absolute h-full rounded-full bg-[#161614]" />
    </Slider.Track>
    <Slider.Thumb className="block h-4 w-4 cursor-pointer rounded-full border border-[#161614]/25 bg-white shadow-[0_1px_3px_rgba(22,22,20,0.22)] transition-transform duration-150 hover:scale-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#161614]/30 active:scale-95" />
  </Slider.Root>
);
