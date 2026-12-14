import React from "react";
import { useLocalSearchParams } from "expo-router";
import { Workspace } from "../screens/Workspace";
import { useUser } from "../components/SessionGate";
export default function Home() {
  const user = useUser();
  const params = useLocalSearchParams<{ group?: string; invite?: string }>();
  return (
    <Workspace
      key={user.uid}
      session={{ user: { id: user.uid, email: user.email || "" } }}
      routeGroup={params.group || null}
      invite={params.invite || null}
    />
  );
}
