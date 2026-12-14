"""Approved scene: covalent bonding in water (steps as in templates.COVALENT; dot-and-cross).
Oxygen: 6 outer electrons (dots: 2 lone pairs + 2 for bonding); each hydrogen: 1 (cross). Text only."""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import numpy as np  # noqa: E402
from manim import BLUE, DOWN, GREY_B, UP, WHITE, YELLOW, Circle, Create, DashedVMobject, Dot, FadeIn, FadeOut, Line, Text, VGroup, Write  # noqa: E402

from _steps import StepScene  # noqa: E402

O_POS = np.array([0.0, 0.5, 0.0])
H_BOND = [np.array([-1.15, -0.35, 0.0]), np.array([1.15, -0.35, 0.0])]  # bonded: shells overlap
H_FAR = [np.array([-4.2, -1.0, 0.0]), np.array([4.2, -1.0, 0.0])]
O_SHELL, H_SHELL, CORE = 0.9, 0.7, 0.3


def unit(v):
    return v / np.linalg.norm(v)


def cross():
    return Text("×", font_size=30, color=WHITE)


def atom(symbol, shell):
    return VGroup(DashedVMobject(Circle(radius=shell, color=BLUE)), Circle(radius=CORE, color=WHITE, fill_color=GREY_B, fill_opacity=0.8), Text(symbol, font_size=28))


class CovalentBonding(StepScene):
    def construct(self):
        self.add(Text("dots: oxygen's electrons    crosses: hydrogen's electrons", font_size=22).to_edge(UP))

        self.step("atoms")
        o = atom("O", O_SHELL).move_to(O_POS)
        # Oxygen's 6: two lone pairs (upper left, upper right) and one bonding electron towards each hydrogen.
        lone = VGroup()
        for ang in (np.deg2rad(125), np.deg2rad(55)):
            d = np.array([np.cos(ang), np.sin(ang), 0])
            n = np.array([-d[1], d[0], 0]) * 0.09
            lone.add(Dot(O_POS + d * O_SHELL + n, color=YELLOW, radius=0.06), Dot(O_POS + d * O_SHELL - n, color=YELLOW, radius=0.06))
        o_bond = [Dot(O_POS + unit(h - O_POS) * O_SHELL * 0.75, color=YELLOW, radius=0.06) for h in H_BOND]
        hs, h_e = [], []
        for far, bond in zip(H_FAR, H_BOND):
            h = atom("H", H_SHELL).move_to(far)
            e = cross().move_to(far + unit(O_POS - bond) * H_SHELL * 0.75)
            hs.append(h)
            h_e.append(e)
        self.play(FadeIn(o), FadeIn(lone), *[FadeIn(d) for d in o_bond], *[FadeIn(h) for h in hs], *[FadeIn(e) for e in h_e], run_time=2)
        self.wait(1)

        self.step("approach")
        moves = []
        for h, e, bond in zip(hs, h_e, H_BOND):
            moves += [h.animate.move_to(bond), e.animate.move_to(bond + unit(O_POS - bond) * H_SHELL * 0.75)]
        self.play(*moves, run_time=2)
        self.wait(0.5)

        self.step("share")
        shifts = []
        for d, e, bond in zip(o_bond, h_e, H_BOND):
            mid = (O_POS + bond) / 2
            perp = unit(np.array([-(bond - O_POS)[1], (bond - O_POS)[0], 0])) * 0.1
            shifts += [d.animate.move_to(mid + perp), e.animate.move_to(mid - perp)]
        self.play(*shifts, run_time=1.5)
        self.wait(1)

        self.step("bonds")
        lines = [Line(O_POS + unit(b - O_POS) * CORE, b - unit(b - O_POS) * CORE, stroke_width=6) for b in H_BOND]
        self.play(*[Create(ln) for ln in lines], *[FadeOut(d) for d in o_bond], *[FadeOut(e) for e in h_e], run_time=1.5)
        self.wait(1)

        self.step("molecule")
        self.play(Write(Text("H₂O: water", font_size=40).move_to([0, -2.3, 0])), run_time=1.5)
        self.play(FadeIn(Text("each H has 2 outer electrons, O has 8: full outer shells", font_size=22).move_to([0, -3.0, 0])), run_time=1)
        self.wait(1.5)
