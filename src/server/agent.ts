import { getLlmConfig, resetLlmHistory, runLlmTurn } from "./llm.ts";
import { detectLanguage, localizeReply, toPlannerText } from "./language.ts";
import { correctCatalogueTypos } from "./typos.ts";
import {
  cartMatchesRequest,
  getPlannerState,
  isAmbiguousRequest,
  isCatalogueBrowseRequest,
  previewAndAsk,
  recoverAfterMisses,
  runPlannerTurn,
  savePlannerState,
  type PlannerTurn,
} from "./planner.ts";
import type { TwiggyMcpClient } from "./mcpClient.ts";
import type { User } from "./types.ts";

async function finishTurn(user: User, turn: PlannerTurn, mcp: TwiggyMcpClient, lang: ReturnType<typeof detectLanguage>): Promise<PlannerTurn> {
  const recovered = await recoverAfterMisses(user, turn, mcp);
  if (recovered.reply.startsWith("Let's start fresh")) resetLlmHistory(user.id);
  return { ...recovered, reply: localizeReply(recovered.reply, lang) };
}

export async function runGenieTurn(user: User, message: string, mcp: TwiggyMcpClient): Promise<PlannerTurn> {
  const state = getPlannerState(user.id);
  const llm = getLlmConfig();
  const lang = detectLanguage(message);
  const normalized = toPlannerText(message);
  const plannerText = correctCatalogueTypos(normalized);
  const correctedTypos = plannerText !== normalized;
  const holdForPlanner =
    state.awaiting === "confirm" ||
    state.awaiting === "high_value" ||
    Boolean(state.pendingAlternative);
  const startingCart = await mcp.call("view_cart");
  const startedEmpty = !startingCart.data?.items?.length;

  if ((correctedTypos || isAmbiguousRequest(plannerText, startedEmpty) || isCatalogueBrowseRequest(plannerText, user.city)) && !holdForPlanner) {
    const turn = await runPlannerTurn(user, plannerText, mcp);
    turn.mode = llm ? `${llm.provider}-llm` : "deterministic-planner";
    return finishTurn(user, turn, mcp, lang);
  }

  if (llm && !holdForPlanner) {
    try {
      const turn = await runLlmTurn(user, message, mcp);
      const cartEmpty = !turn.cart?.items?.length;
      const mismatched = !cartEmpty && !cartMatchesRequest(plannerText, turn.cart);
      if ((cartEmpty || mismatched) && !turn.placedOrder && !isAmbiguousRequest(plannerText, true)) {
        if (mismatched) {
          for (const item of turn.cart.items ?? []) {
            await mcp.call("add_to_cart", { dish_id: item.dish_id, quantity: -item.quantity });
          }
          turn.state.awaiting = "none";
          turn.state.confirmationId = undefined;
        }
        const recovered = await runPlannerTurn(user, plannerText, mcp);
        recovered.mode = turn.mode;
        recovered.usage = turn.usage;
        return finishTurn(user, recovered, mcp, lang);
      }
      if (!cartEmpty && !turn.placedOrder && turn.state.awaiting === "none") {
        turn.reply = await previewAndAsk(mcp, turn.state, turn.reply || "Here is the current cart.");
        const cart = await mcp.call("view_cart");
        turn.cart = cart.data;
        turn.traces = [...mcp.traces];
        savePlannerState(user.id, turn.state);
      }
      return finishTurn(user, turn, mcp, lang);
    } catch (error) {
      const fallback = await runPlannerTurn(user, plannerText, mcp);
      fallback.mode = "deterministic-planner";
      console.error("llm fallback", error);
      return finishTurn(user, fallback, mcp, lang);
    }
  }

  const turn = await runPlannerTurn(user, plannerText, mcp);
  turn.mode = "deterministic-planner";
  return finishTurn(user, turn, mcp, lang);
}
