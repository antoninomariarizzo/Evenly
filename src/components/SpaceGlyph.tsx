import React from "react";
import MaterialCommunityIcons from "@expo/vector-icons/MaterialCommunityIcons";
import type { SpaceIcon } from "../../shared/model";
import { colors } from "./ui";
const names = {
  house: "home-outline",
  plane: "airplane",
  mountain: "terrain",
  party: "party-popper",
  people: "account-group-outline",
} as const;
export function SpaceGlyph({ icon = "house" }: { icon?: SpaceIcon }) {
  return (
    <MaterialCommunityIcons name={names[icon]} size={27} color={colors.green} />
  );
}
