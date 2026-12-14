import React from "react";
import { Link } from "expo-router";
import { Card, Title } from "../components/ui";
export default function NotFound() {
  return (
    <Card>
      <Title>Page not found</Title>
      <Link href="/">Back to your groups</Link>
    </Card>
  );
}
