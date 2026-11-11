// Sign-in and the shell, rendered; and the step-up rule.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { Shell } from "../src/App.tsx";
import { ApiError, createApi } from "../src/api.ts";
import { Cancelled, type Me, SignIn, withStepUp } from "../src/session.tsx";

const api = createApi({ fetch: (async () => new Response("{}")) as typeof fetch });
const me = (roles: Me["roles"]): Me => ({
  kind: "user",
  userId: "u1",
  email: "dana@lab.example",
  roles,
  organization: "o1",
  org: { id: "o1", slug: "demo-lab", name: "Demo Lab", profile: "generic" },
});

describe("signing in", () => {
  test("the first step asks for the organization, email, and password, each labelled", () => {
    const html = renderToStaticMarkup(<SignIn api={api} onSignedIn={() => {}} />);
    for (const id of ["organization", "email", "password"]) {
      expect(html).toContain(`for="${id}"`);
      expect(html).toContain(`id="${id}"`);
    }
    // Attribute names are not case-sensitive; React's server output keeps its own casing.
    expect(html.toLowerCase()).toContain('autocomplete="current-password"');
  });
});

describe("the shell", () => {
  test("names the organization and the user, and shows the sections of the user's roles", () => {
    const html = renderToStaticMarkup(
      <Shell api={api} me={me(["receiver"])} route={{ name: "intakes" }} onSignedOut={() => {}} />,
    );
    expect(html).toContain("Demo Lab");
    expect(html).toContain("dana@lab.example");
    expect(html).toContain("Sample receiver");
    expect(html).toContain('<a href="/intakes" aria-current="page">Intakes</a>');
    expect(html).not.toContain(">COAs<");
    expect(html).not.toContain(">Settings<");
  });
});

describe("step-up", () => {
  const stepUp = () => new ApiError(401, { title: "Step-up required", stepUp: true });

  test("asked for: the user confirms, and the action runs again", async () => {
    let calls = 0;
    const action = async () => {
      calls++;
      if (calls === 1) throw stepUp();
      return "approved";
    };
    let asked = 0;
    const result = await withStepUp(action, async () => {
      asked++;
      return true;
    });
    expect(result).toBe("approved");
    expect([calls, asked]).toEqual([2, 1]);
  });

  test("cancelled: the action is not run again", async () => {
    let calls = 0;
    const action = async () => {
      calls++;
      throw stepUp();
    };
    await expect(withStepUp(action, async () => false)).rejects.toBeInstanceOf(Cancelled);
    expect(calls).toBe(1);
  });

  test("any other error passes through without asking", async () => {
    let asked = false;
    const failure = new ApiError(409, { title: "Conflict" });
    await expect(
      withStepUp(
        async () => {
          throw failure;
        },
        async () => {
          asked = true;
          return true;
        },
      ),
    ).rejects.toBe(failure);
    expect(asked).toBe(false);
  });
});
